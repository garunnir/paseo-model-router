// The memory file and its one writer. The file is the plugin's own and not a settings document: those can only be saved
// from a screen, and Paseo deletes them with the plugin.

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { MEMORY_VERSION, type MemoryEntry, MemoryFileSchema } from "../../shared/memory.ts";
import { PASEO_HOME } from "../paseo/config-file.ts";
import { applyChange, type ChangeResult, type MemoryChange } from "./apply-change.ts";

/** The folder Paseo's plugin reference names for a plugin's data (`server.dataDir`, not in the SDK used here yet). */
export const memoryFile = (paseoHome: string = PASEO_HOME) => path.join(paseoHome, "plugin-data", "model-router", "memory.json");

const RENAME_RETRIES = 5;
const RENAME_WAIT_MS = 150;

/** Throws when a file is there but cannot be read, or is of another version. Nobody may take that for an empty one. */
async function readEntries(file: string): Promise<MemoryEntry[]> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error(`기억 파일을 읽지 못했습니다 (${file}): ${err instanceof Error ? err.message : String(err)}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    // Said below: broken text is of no known shape either.
  }
  const parsed = MemoryFileSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`기억 파일이 깨졌거나 다른 버전의 것입니다 (${file}). 파일은 그대로 두었고, 고쳐질 때까지 기억은 세션에 전달되지도 새로 저장되지도 않습니다.`);
  return parsed.data.entries;
}

/** Windows refuses to rename over a file that another process holds open. */
async function replaceFile(from: string, to: string, move: typeof rename) {
  for (let tries = 0; ; tries += 1) {
    try {
      return await move(from, to);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? "";
      if (tries >= RENAME_RETRIES || !["EBUSY", "EPERM", "EACCES"].includes(code)) throw err;
      await wait(RENAME_WAIT_MS);
    }
  }
}

async function writeEntries(file: string, entries: readonly MemoryEntry[], move: typeof rename) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify({ version: MEMORY_VERSION, entries }, null, 2)}\n`, { encoding: "utf8", flush: true });
    await replaceFile(temp, file, move);
  } catch (err) {
    await rm(temp, { force: true }).catch(() => {});
    throw new Error(`기억을 저장하지 못했습니다: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export interface MemoryStore {
  read(): Promise<MemoryEntry[]>;
  /** Every change goes through here, one after the other, each on the file as the one before left it. */
  change(change: MemoryChange): Promise<ChangeResult>;
  /** Told after a change was written. */
  subscribe(listener: () => void): () => void;
}

export function createMemoryStore(file: string = memoryFile(), move: typeof rename = rename): MemoryStore {
  const listeners = new Set<() => void>();
  let last: Promise<unknown> = Promise.resolve();

  async function changeNow(change: MemoryChange): Promise<ChangeResult> {
    const before = await readEntries(file);
    const newId = () => {
      for (;;) {
        const id = randomUUID().slice(0, 6);
        if (!before.some((entry) => entry.id === id)) return id;
      }
    };
    const { entries, result } = applyChange(before, change, { now: new Date().toISOString(), newId });
    if (result.status === "done") {
      await writeEntries(file, entries, move);
      for (const listener of listeners) listener();
    }
    return result;
  }

  return {
    read: () => readEntries(file),
    change(change) {
      const run = last.then(() => changeNow(change));
      last = run.catch(() => {});
      return run;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
