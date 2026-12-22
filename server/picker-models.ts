// Keeps Paseo's "shown models" (`agents.providers.<id>.shownModels`) on the models of the agent profiles. Pickers put those
// first and fold the rest away; the provider settings and the profile editor still list every model, which is why this never
// writes `models` (that replaces the list everywhere). client/web.ts hides the folded rest where the app runs as a web page.

import { readFileSync, watch } from "node:fs";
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

const PASEO_HOME = process.env.PASEO_HOME?.trim() || path.join(os.homedir(), ".paseo");
const CONFIG_NAME = "config.json";

export type ProfileModel = Pick<RouterProfile, "provider" | "model">;

/** The profiles' models as saved, or null while the file is being written or missing. */
function readProfileModels(): ProfileModel[] | null {
  try {
    const config = JSON.parse(readFileSync(path.join(PASEO_HOME, CONFIG_NAME), "utf8")) as {
      daemon?: { agentProfiles?: { provider: string; model?: string }[] };
    };
    return (config.daemon?.agentProfiles ?? []).map((p) => ({ provider: p.provider, model: p.model ?? null }));
  } catch {
    return null;
  }
}

/** Reports a write of Paseo's config.json: Paseo has no event for a profile edit. The folder is watched, as a save may replace the file. */
export function watchConfig(onWrite: () => void): () => void {
  let settle: NodeJS.Timeout | undefined;
  const watcher = watch(PASEO_HOME, (_event, file) => {
    if (file !== CONFIG_NAME) return;
    clearTimeout(settle);
    settle = setTimeout(onWrite, 100); // One save is several events.
  });
  watcher.on("error", (err) => console.error("[model-router] config watch failed:", err));
  return () => {
    clearTimeout(settle);
    watcher.close();
  };
}

/**
 * Syncs at start and on `changed()` (setting switched, config written) when the setting or a profile's model really differs,
 * so the plugin's own writes end there. Only a failed sync runs again by itself. `wanted` null = settings unreadable: touch nothing.
 */
export function startPickerSync(
  wanted: () => Promise<boolean | null>,
  sync: (profileModelsOnly: boolean) => Promise<void> = syncPickerModels,
  { retryMs = 5_000, read = readProfileModels }: { retryMs?: number; read?: () => ProfileModel[] | null } = {},
) {
  const listeners = new Set<(models: ProfileModel[] | null) => void>();
  /** What the pickers are limited to; null = everything is shown, undefined = not known yet. */
  let limit: ProfileModel[] | null | undefined;
  let synced: string | null = null;
  let applied: boolean | null = null;
  let running = false;
  let again = false;
  let stopped = false;
  let retry: NodeJS.Timeout | undefined;

  const run = async () => {
    const on = await wanted();
    if (on === null) return;
    const models = read();
    if (!models) throw new Error("config.json is not readable");
    const next = on ? models : null;
    if (limit === undefined || JSON.stringify(next) !== JSON.stringify(limit)) {
      limit = next;
      for (const listener of listeners) listener(next);
    }
    const key = JSON.stringify(models);
    if (key === synced && on === applied) return;
    // Off since the start: the checkmarks are the user's own.
    if (on || applied === true) await sync(on);
    synced = key;
    applied = on;
  };
  const changed = async () => {
    again = true;
    if (running) return;
    running = true;
    clearTimeout(retry);
    while (again && !stopped) {
      again = false;
      try {
        await run();
      } catch (err) {
        console.error("[model-router] picker model sync failed, trying again:", err);
        clearTimeout(retry);
        if (!stopped) retry = setTimeout(() => void changed(), retryMs);
      }
    }
    running = false;
  };
  void changed();

  return {
    changed: () => void changed(),
    /** Calls `listener` with the current limit and on every change of it. */
    subscribe(listener: (models: ProfileModel[] | null) => void): () => void {
      listeners.add(listener);
      if (limit !== undefined) listener(limit);
      return () => void listeners.delete(listener);
    },
    stop() {
      stopped = true;
      clearTimeout(retry);
      listeners.clear();
    },
  };
}
