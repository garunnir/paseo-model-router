// This file never says what is outside, as a new test may forget to.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { startBackgroundJobs } from "./background-jobs.ts";
import { memoryFile } from "./memory/memory-store.ts";
import { outside } from "./outside.ts";
import { readConfigFile } from "./paseo/config-file.ts";
import { watchConfig } from "./paseo/config-watch.ts";
import { withDaemon } from "./paseo/daemon-client.ts";
import { pluginDir } from "./paseo/plugin-dir.ts";
import { startPlugin } from "./plugin.ts";
import { countMonths, readMonths } from "./staff/month-record.ts";
import { pagesFolder } from "./work/work-pages.ts";

const UNSAID = /nobody said what is outside/;

describe("code that was not told where it runs", () => {
  const server = { registerSettings: () => ({ read: async () => null, subscribe: () => () => {} }), handle: () => {}, addHook: () => () => {} };
  const reaches: Record<string, () => unknown> = {
    "anything outside": outside,
    "Paseo's config": () => readConfigFile(),
    "the watch of it": () => watchConfig(() => {}),
    "workspace pages": pagesFolder,
    "the memory file": () => memoryFile(),
    "the plugin's folder": () => pluginDir(),
    "the plugin's folder, when only the home is known": () => pluginDir(path.join(import.meta.dirname, "no-such-home")),
    "the daemon": () => withDaemon("test", async () => {}),
    "the months": () => readMonths(),
    "the monthly count": () => countMonths(async () => assert.fail("it ran")),
    "the background jobs": startBackgroundJobs,
    "the plugin": () => startPlugin(server as any),
  };
  for (const [name, reach] of Object.entries(reaches)) {
    it(`does not reach ${name}`, () => assert.rejects(async () => reach(), UNSAID));
  }
});

// Read as text, this cannot see a path or a module name built from pieces, nor what goes over the network.
describe("only `real.ts` knows the user's machine, and only the entries know it", () => {
  const ROOT = fileURLToPath(new URL("..", import.meta.url));
  const files = [
    ...["index.server.ts", "index.client.tsx"],
    ...["server", "shared", "client"].flatMap((folder) => readdirSync(path.join(ROOT, folder), { recursive: true, encoding: "utf8" }).map((file) => `${folder}/${file.replaceAll("\\", "/")}`)),
  ].filter((file) => /\.tsx?$/.test(file));
  const having = (pattern: RegExp) => files.filter((file) => pattern.test(readFileSync(path.join(ROOT, file), "utf8"))).sort();
  const importing = (name: string) => having(new RegExp(`(from|import)\\s*\\(?\\s*["'][^"']*/${name}\\.ts["']`));

  const machine: Record<string, RegExp> = {
    "a path with a drive letter": /\b[A-Za-z]:[\\/]/,
    "the environment": /\bprocess\.env\b/,
    "the module for the home and temporary folders, or the one for processes": /["'](node:)?(os|child_process)["']/,
    "Paseo's way to start a process": /\b(execCommand|spawnProcess)\b[^;]*\bfrom\s*["']@getpaseo\/plugin\/server["']/,
  };
  for (const [what, pattern] of Object.entries(machine)) {
    it(`it alone has ${what}`, () => assert.deepEqual(having(pattern), ["server/real.ts"]));
  }
  it("an entry alone imports it, and nothing imports an entry", () => {
    assert.ok(files.length > 100, String(files.length));
    assert.deepEqual(importing("real"), ["index.server.ts", "server/cli.ts", "server/try-mode.ts"]);
    assert.deepEqual(importing("(cli|try-mode|index\\.server)"), []);
  });
  it("it and `testOutside` alone say what is outside", () => {
    assert.deepEqual(having(/\bimport\s*{[^}]*\bsetOutside\b/), ["server/real.ts", "server/test-folder.ts"]);
  });
});
