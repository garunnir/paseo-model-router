import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { it } from "node:test";
import { testOutside } from "../test-folder.ts";
import { daemonAddress } from "./daemon-client.ts";

const { home, asked } = testOutside(undefined, async () => ({ stdout: '{"listen":"from-the-command"}' }));
const file = path.join(home, "paseo.pid");
const address = async (text: string) => {
  writeFileSync(file, text);
  asked.length = 0;
  return [await daemonAddress(), asked.length];
};

it("the address is the one the running daemon wrote, and no process is started", async () => {
  assert.deepEqual(await address(JSON.stringify({ pid: process.pid, listen: "127.0.0.1:6767" })), ["127.0.0.1:6767", 0]);
});

it("Paseo's command is asked when the file is missing, broken, says no address or is of a daemon that is gone", async () => {
  const gone = 2_147_483_644;
  assert.throws(() => process.kill(gone, 0), { code: "ESRCH" });
  for (const text of ["", "{ broken", "null", "{}", JSON.stringify({ pid: process.pid }), JSON.stringify({ pid: 0, listen: "old" }), JSON.stringify({ pid: gone, listen: "old" })]) {
    assert.deepEqual(await address(text), ["from-the-command", 1], text);
  }
  rmSync(file);
  assert.equal(await daemonAddress(), "from-the-command");
  assert.deepEqual(asked.at(-1), "paseo daemon status --json");
});
