// Keeps which quota pool is mobilized: `urgent.json`, which the CLI reads too. The daemon's plugin alone writes it, one change
// after the other. A file that cannot be read means nothing is mobilized: routing then goes by the saved order, as always.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { NOT_URGENT, urgentRevision, type UrgentState, UrgentStateSchema } from "../../shared/urgent.ts";
import { replaceFile } from "../replace-file.ts";

const urgentFile = (paseoHome: string) => path.join(paseoHome, "plugin-data", "model-router", "urgent.json");

export async function loadUrgent(paseoHome: string): Promise<UrgentState> {
  try {
    return UrgentStateSchema.parse(JSON.parse(await readFile(urgentFile(paseoHome), "utf8")));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.error("[model-router] urgent.json unreadable, nothing is mobilized:", err);
    return NOT_URGENT;
  }
}

export interface UrgentStore {
  read(): Promise<UrgentState>;
  /** The pool as it stands now, without a wait; null before the first `read` has ended. */
  pool(): string | null;
  /**
   * Mobilizes a pool, or none. `against` = the activation the asker saw. False = it is another one by now and nothing changed,
   * unless what is asked for already holds.
   */
  set(activePoolKey: string | null, against: string): Promise<boolean>;
  subscribe(listener: () => void): () => void;
}

export function createUrgentStore(paseoHome: string): UrgentStore {
  let state: UrgentState | undefined;
  let loading: Promise<UrgentState> | undefined;
  let changes: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();

  const read = async () => state ?? (await (loading ??= loadUrgent(paseoHome).then((loaded) => (state = loaded))));
  const change = async (activePoolKey: string | null, against: string) => {
    const now = await read();
    if (now.activePoolKey === activePoolKey) return true;
    if (urgentRevision(now) !== against) return false;
    const next = activePoolKey === null ? NOT_URGENT : { activePoolKey, activatedAt: new Date().toISOString() };
    await replaceFile(urgentFile(paseoHome), JSON.stringify(next));
    state = next;
    for (const listener of listeners) listener();
    return true;
  };

  return {
    read,
    pool: () => state?.activePoolKey ?? null,
    set(activePoolKey, against) {
      const result = changes.then(() => change(activePoolKey, against));
      changes = result.catch(() => {});
      return result;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
