import type { PluginSettings } from "@getpaseo/plugin/server";
import type { output, ZodType } from "zod";

export interface SettingsCache<Values> {
  /** Null = the settings cannot be read. The caller says what happens then: defaults know nothing of what the user switched off. */
  read(): Promise<Values | null>;
  stop(): void;
}

export function createSettingsCache<Schema extends ZodType>(
  store: PluginSettings<Schema>,
): SettingsCache<output<Schema>> {
  let cached: output<Schema> | null = null;

  let changes = 0;
  const stop = store.subscribe((state) => {
    changes += 1;
    cached = state.status === "ready" ? state.values : null;
  });

  async function read(): Promise<output<Schema> | null> {
    if (cached) return cached;
    const before = changes;
    try {
      const state = await store.read();
      // Told of a newer state meanwhile: this answer is the old one.
      if (changes !== before) return cached;
      if (state.status === "ready") {
        cached = state.values;
        return state.values;
      }
      cached = null;
    } catch (err) {
      if (changes === before) cached = null;
      console.error("[model-router] failed to read settings:", err);
    }
    return null;
  }

  return { read, stop };
}
