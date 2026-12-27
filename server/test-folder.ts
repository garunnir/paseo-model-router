// A folder of a test's own: in this checkout, where git ignores it, never in the system's temporary folder, which is on C.

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BASE = fileURLToPath(new URL("../.tmp", import.meta.url));

/** Removed when the test's process ends. It is inside a git repository: see `NO_REPOSITORY`. */
export function testFolder(): string {
  mkdirSync(BASE, { recursive: true });
  const dir = mkdtempSync(path.join(BASE, "test-"));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A folder outside any repository. It does not exist, and nothing is to be written there. */
export const NO_REPOSITORY = path.join(path.parse(BASE).root, "no-such-folder", "deep");
