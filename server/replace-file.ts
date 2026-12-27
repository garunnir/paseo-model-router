// Writes a whole file at once: whoever reads it meanwhile gets the old text or the new one, never a part.

import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const RENAME_RETRIES = 5;
const RENAME_WAIT_MS = 150;

/** Windows refuses to rename over a file that another process holds open. */
async function moveOver(from: string, to: string, move: typeof rename) {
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

export async function replaceFile(file: string, text: string, move: typeof rename = rename): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, text, { encoding: "utf8", flush: true });
    await moveOver(temp, file, move);
  } catch (err) {
    await rm(temp, { force: true }).catch(() => {});
    throw err;
  }
}
