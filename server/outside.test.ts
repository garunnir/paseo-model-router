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

const UNSAID = /nobody said what is outside/;

describe("code that was not told where it runs", () => {
  const server = { registerSettings: () => ({ read: async () => null, subscribe: () => () => {} }), handle: () => {}, addHook: () => () => {} };
  const reaches: Record<string, () => unknown> = {
    "anything outside": outside,
    "Paseo's config": () => readConfigFile(),
    "the watch of it": () => watchConfig(() => {}),
    "the memory file": () => memoryFile(),
    "the plugin's folder, where the work pages are": () => pluginDir(),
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

describe("only the entries are pointed at the user's machine", () => {
  const ROOT = fileURLToPath(new URL("..", import.meta.url));
  const files = [
    ...["index.server.ts", "index.client.tsx"],
    ...["server", "shared", "client"].flatMap((folder) => readdirSync(path.join(ROOT, folder), { recursive: true, encoding: "utf8" }).map((file) => `${folder}/${file.replaceAll("\\", "/")}`)),
  ].filter((file) => /\.tsx?$/.test(file) && file !== "server/outside.test.ts");
  const having = (pattern: RegExp, among = files) => among.filter((file) => pattern.test(readFileSync(path.join(ROOT, file), "utf8"))).sort();
  const code = files.filter((file) => !file.endsWith(".test.ts"));

  it("`real.ts` alone names a place on this machine or can start a process", () => {
    assert.ok(code.length > 50, String(code.length));
    assert.deepEqual(having(/\b[A-Z]:[\\/]|\bPASEO_(HOME|BIN)\b|\bhomedir\b|\b(exec|spawn)[A-Z]\w*|\bchild_process\b/, code), ["server/real.ts"]);
  });
  it("an entry alone imports it, and nothing imports an entry", () => {
    const importing = (name: string) => having(new RegExp(`(from|import)\\s*\\(?\\s*["'][^"']*/${name}\\.ts["']`));
    assert.deepEqual(importing("real"), ["index.server.ts", "server/cli.ts", "server/try-mode.ts"]);
    assert.deepEqual(importing("(cli|try-mode|index\\.server)"), []);
  });
  it("what is outside is said by `real.ts` and by `testOutside`, nowhere else", () => {
    assert.deepEqual(having(/\bsetOutside\b/), ["server/outside.ts", "server/real.ts", "server/test-folder.ts"]);
  });
  it("nothing uses the system's temporary folder, which is on C", () => assert.deepEqual(having(/\btmpdir\b/), []));
});
