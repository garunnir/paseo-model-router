// Decides when the pickers' models have to be written again (shown-models.ts writes them).

import type { RouterProfile } from "../../shared/route.ts";
import { readConfigFile } from "../paseo/config-file.ts";
import { syncPickerModels } from "./shown-models.ts";

export type ProfileModel = Pick<RouterProfile, "provider" | "model">;

const readProfileModels = (): ProfileModel[] | null =>
  readConfigFile()?.profiles.map(({ provider, model }) => ({ provider, model })) ?? null;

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
    if (on === null || stopped) return;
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
