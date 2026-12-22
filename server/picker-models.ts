// Keeps Paseo's "shown models" (`agents.providers.<id>.shownModels`) on the models of the agent profiles. Pickers put those
// first and fold the rest away; the provider settings and the profile editor still list every model, which is why this never
// writes `models` (that replaces the list everywhere). client/web.ts hides the folded rest where the app runs as a web page.

import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RouterProfile } from "../shared/types.ts";
import { withDaemon } from "./daemon-client.ts";

interface ProviderEntry {
  extends?: string;
  shownModels?: string[];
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

/** The providers whose shown models have to change. Off shows everything again; derived providers were never set here. */
export function shownModelChanges(
  providers: Readonly<Record<string, ProviderEntry>>,
  wanted: ReadonlyMap<string, string[]>,
  profileModelsOnly: boolean,
): [provider: string, shownModels: string[]][] {
  const target = profileModelsOnly
    ? [...wanted]
    : Object.entries(providers).filter(([, entry]) => entry.shownModels?.length).map(([id]): [string, string[]] => [id, []]);
  return target.filter(
    ([id, ids]) => !providers[id]?.extends && JSON.stringify(providers[id]?.shownModels ?? []) !== JSON.stringify(ids),
  );
}

export async function syncPickerModels(profileModelsOnly: boolean): Promise<void> {
  await withDaemon("model-router-picker", async (daemon) => {
    const { config } = await daemon.getDaemonConfig();
    const wanted = wantedModels((config.agentProfiles ?? []).map((p) => ({ provider: p.provider, model: p.model ?? null })));
    for (const [provider, shownModels] of shownModelChanges(config.providers ?? {}, wanted, profileModelsOnly)) {
      await daemon.patchDaemonConfig({ providers: { [provider]: { shownModels } } });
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
      // Recorded first: a failing sync waits for the next change instead of retrying every tick. Switching off does retry:
      // nothing would clear the checkmarks later.
      seen = now;
      const turnedOff = !on && applied === true; // Off since the start: the checkmarks are the user's own.
      if (!turnedOff) applied = on;
      if (on || turnedOff) await sync(on);
      applied = on;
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
