import type { PluginSettings } from "@getpaseo/plugin/server";
import type { output, ZodType } from "zod";

/** Settings with the revision of the saved document they are of. */
export interface Saved<Values> {
  values: Values;
  revision: string;
}

export interface SettingsCache<Values> {
  /** Null = the settings cannot be read. The caller says what happens then: defaults know nothing of what the user switched off. */
  read(): Promise<Values | null>;
  /** The same, for an answer that has to say which saved document it was computed from. */
  readSaved(): Promise<Saved<Values> | null>;
  stop(): void;
}

export function createSettingsCache<Schema extends ZodType>(
  store: PluginSettings<Schema>,
): SettingsCache<output<Schema>> {
  type State = Awaited<ReturnType<typeof store.read>>;
  const savedIn = (state: State): Saved<output<Schema>> | null =>
    state.status === "ready" ? { values: state.values, revision: state.revision } : null;
  let cached: Saved<output<Schema>> | null = null;

  let changes = 0;
  const stop = store.subscribe((state) => {
    changes += 1;
    cached = savedIn(state);
  });

  async function readSaved(): Promise<Saved<output<Schema>> | null> {
    if (cached) return cached;
    const before = changes;
    try {
      const state = await store.read();
      // Told of a newer state meanwhile: this answer is the old one.
      if (changes !== before) return cached;
      cached = savedIn(state);
      return cached;
    } catch (err) {
      if (changes === before) cached = null;
      console.error("[model-router] failed to read settings:", err);
    }
    return null;
  }

  return { read: async () => (await readSaved())?.values ?? null, readSaved, stop };
}
