// Keeps Paseo's model pickers on the models of the agent profiles: `agents.providers.<id>.models` replaces a provider's
// discovered list, so a model outside the profiles is not even found by search. The profile editor picks from the same
// list, so the setting has to be off while a profile gets a model that no profile uses yet.

import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RouterProfile } from "../shared/types.ts";
import { withDaemon } from "./daemon-client.ts";

interface Option {
  id: string;
  label: string;
  description?: string;
  isDefault?: boolean;
}
export interface ListedModel extends Option {
  thinkingOptions?: Option[];
}
export interface DiscoveredModel extends ListedModel {
  defaultThinkingOptionId?: string;
}
interface ProviderEntry {
  extends?: string;
  models?: ListedModel[];
}

/** Provider → its profiles' models, in profile order. */
export function wantedModels(profiles: readonly Pick<RouterProfile, "provider" | "model">[]): Map<string, string[]> {
  const wanted = new Map<string, string[]>();
  for (const { provider, model } of profiles) {
    if (!model) continue;
    const ids = wanted.get(provider) ?? [];
    if (!ids.includes(model)) ids.push(model);
    wanted.set(provider, ids);
  }
  return wanted;
}

function option({ id, label, description }: Option, isDefault: boolean): Option {
  return { id, label, ...(description ? { description } : {}), ...(isDefault ? { isDefault: true } : {}) };
}

/** The list for one provider, or null when a wanted model is in neither the current nor the discovered list. */
export function listFor(
  ids: readonly string[],
  current: readonly ListedModel[],
  discovered: readonly DiscoveredModel[],
): ListedModel[] | null {
  const found = ids.map((id) => discovered.find((m) => m.id === id) ?? current.find((m) => m.id === id));
  if (found.some((m) => !m)) return null;
  const models = found as DiscoveredModel[];
  const defaultId = [...current, ...discovered].find((m) => m.isDefault && ids.includes(m.id))?.id ?? ids[0];
  return models.map((m) => ({
    ...option(m, m.id === defaultId),
    ...(m.thinkingOptions?.length
      ? { thinkingOptions: m.thinkingOptions.map((t) => option(t, m.defaultThinkingOptionId ? t.id === m.defaultThinkingOptionId : t.isDefault === true)) }
      : {}),
  }));
}

const sameIds = (models: readonly ListedModel[], ids: readonly string[]) =>
  models.length === ids.length && ids.every((id) => models.some((m) => m.id === id));

/** Brings every provider that has profiles in line; `profileModelsOnly` false gives all of them their full list back. */
export async function syncPickerModels(profileModelsOnly: boolean): Promise<void> {
  await withDaemon("model-router-picker", async (daemon) => {
    const { config } = await daemon.getDaemonConfig();
    const providers = (config.providers ?? {}) as Record<string, ProviderEntry>;
    const setModels = (provider: string, models: ListedModel[]) =>
      daemon.patchDaemonConfig({ providers: { [provider]: { models } } });

    if (!profileModelsOnly) {
      for (const [provider, entry] of Object.entries(providers)) {
        // An empty list means "no replacement". Derived providers were never set by this plugin.
        if (entry.models?.length && !entry.extends) await setModels(provider, []);
      }
      return;
    }

    for (const [provider, ids] of wantedModels((config.agentProfiles ?? []).map((p) => ({ provider: p.provider, model: p.model ?? null })))) {
      const current = providers[provider]?.models ?? [];
      if (providers[provider]?.extends || sameIds(current, ids)) continue;
      let next = current.length > 0 ? listFor(ids, current, []) : null;
      if (!next) {
        // Paseo skips discovery while a replacement list is set, so it comes off for the lookup.
        if (current.length > 0) await setModels(provider, []);
        // A provider that cannot answer counts as knowing no model, so its list is put back below.
        const discovered = (await daemon.listProviderModels(provider).catch(() => null))?.models ?? [];
        next = listFor(ids, current, discovered);
        if (!next) {
          const known = new Set([...current, ...discovered].map((m) => m.id));
          console.error(`[model-router] ${provider}: no such model: ${ids.filter((id) => !known.has(id)).join(", ")}; picker list left as it was`);
          if (current.length > 0) await setModels(provider, current);
          continue;
        }
      }
      await setModels(provider, next);
    }
  });
}

const CONFIG_FILE = path.join(process.env.PASEO_HOME?.trim() || path.join(os.homedir(), ".paseo"), "config.json");

/** Changes only when a profile's provider or model does, so the plugin's own writes never start another sync. */
function profileStamp(): string | null {
  try {
    const config = JSON.parse(readFileSync(CONFIG_FILE, "utf8")) as {
      daemon?: { agentProfiles?: { provider: string; model?: string }[] };
    };
    return JSON.stringify((config.daemon?.agentProfiles ?? []).map((p) => [p.provider, p.model]));
  } catch {
    return null; // Being written, or missing: look again on the next tick.
  }
}

/**
 * Syncs at start, when `changed()` finds the setting switched, and when the profiles in config.json change (Paseo tells
 * plugins nothing about them). `wanted` null = settings unreadable: touch nothing.
 */
export function startPickerSync(
  wanted: () => Promise<boolean | null>,
  sync: (profileModelsOnly: boolean) => Promise<void> = syncPickerModels,
  { intervalMs = 5_000, stamp = profileStamp }: { intervalMs?: number; stamp?: () => string | null } = {},
): { changed(): void; stop(): void } {
  let seen: string | null = null;
  let applied: boolean | null = null;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const now = stamp();
      const on = await wanted();
      if (on === null || now === null || (now === seen && on === applied)) return;
      // Recorded first: a failing sync waits for the next change instead of retrying every tick.
      seen = now;
      const turnedOff = !on && applied !== false;
      applied = on;
      if (on || turnedOff) await sync(on);
    } catch (err) {
      console.error("[model-router] picker model sync failed:", err);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  void tick();
  return { changed: () => void tick(), stop: () => clearInterval(timer) };
}
