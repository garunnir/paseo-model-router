// A folder of a test's own: in this checkout, where git ignores it, never in the system's temporary folder, which is on C.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Outside, setOutside } from "./outside.ts";

const BASE = fileURLToPath(new URL("../.tmp", import.meta.url));

/** Removed when the test's process ends. It is inside a git repository: see `outsideRepositories`. */
export function testFolder(): string {
  mkdirSync(BASE, { recursive: true });
  const dir = mkdtempSync(path.join(BASE, "test-"));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Tells the code under test that all there is outside it is in a folder of the test's own. A process it asks for is noted in `asked` and refused, or answered by `run`. */
export function testOutside(env: Record<string, string> = { OF: "the test" }, run?: Outside["run"]): { home: string; asked: string[] } {
  const home = testFolder();
  const asked: string[] = [];
  setOutside({
    paseoHome: home,
    usualPluginDir: path.join(home, "usual-plugin-dir"),
    gameRepo: path.join(home, "game"),
    usageRecorder: "recorder",
    paseoBin: "paseo",
    opencodeBin: "opencode",
    nodeBin: path.join(home, "node"),
    env,
    run: async (command, args, options) => {
      asked.push([command, ...args].join(" "));
      if (run) return run(command, args, options);
      throw new Error(`a test starts no process: ${command}`);
    },
  });
  return { home, asked };
}

/** The nearest folder above this checkout that is in no repository. Nothing is to be written there. */
export function outsideRepositories(): string {
  const isRepository = (folder: string) => existsSync(path.join(folder, ".git"));
  let outside = path.resolve(BASE, "../..");
  for (let folder = outside; folder !== path.dirname(folder); folder = path.dirname(folder)) {
    if (isRepository(folder)) outside = path.dirname(folder);
  }
  assert.ok(!isRepository(path.parse(outside).root), "every folder above this checkout is in a repository");
  return outside;
}
