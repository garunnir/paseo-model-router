// A folder of a test's own: in this checkout, where git ignores it, never in the system's temporary folder, which is on C.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BASE = fileURLToPath(new URL("../.tmp", import.meta.url));

/** Removed when the test's process ends. It is inside a git repository: see `outsideRepositories`. */
export function testFolder(): string {
  mkdirSync(BASE, { recursive: true });
  const dir = mkdtempSync(path.join(BASE, "test-"));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A folder that is there and in no repository: the one this checkout is in. Nothing is to be written there. */
export function outsideRepositories(): string {
  const outside = path.resolve(BASE, "../..");
  assert.ok(existsSync(outside), outside);
  for (let folder = outside; ; folder = path.dirname(folder)) {
    assert.ok(!existsSync(path.join(folder, ".git")), `${folder} is a repository`);
    if (path.dirname(folder) === folder) return outside;
  }
}
