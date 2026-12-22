import type { PluginSettings } from "@getpaseo/plugin/server";
import type { output, ZodType } from "zod";

export interface SettingsCache<Values> {
  /** Returns null if settings cannot be read (fail closed: hooks with side effects and pick_model). */
  readReady(): Promise<Values | null>;
  /** Falls back to defaults for read-only views. */
  readOrDefault(): Promise<Values>;
  stop(): void;
}

export function createSettingsCache<Schema extends ZodType>(
  store: PluginSettings<Schema>,
  fallback: output<Schema>,
): SettingsCache<output<Schema>> {
  let cached: output<Schema> | null = null;

  const stop = store.subscribe((state) => {
    cached = state.status === "ready" ? state.values : null;
  });

  async function readReady(): Promise<output<Schema> | null> {
    if (cached) return cached;
    try {
      const state = await store.read();
      if (state.status === "ready") {
        cached = state.values;
        return state.values;
      }
      cached = null;
    } catch (err) {
      cached = null;
      console.error("[model-router] failed to read settings:", err);
    }
    return null;
  }

  async function readOrDefault(): Promise<output<Schema>> {
    return (await readReady()) ?? fallback;
  }

  return { readReady, readOrDefault, stop };
}
