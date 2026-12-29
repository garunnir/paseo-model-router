// A file of its own: what is outside is said once in a process.

import assert from "node:assert/strict";
import { cpSync } from "node:fs";
import path from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { outside } from "../outside.ts";
import { testOutside } from "../test-folder.ts";
import { sealedLaunch } from "./seal.ts";

it("OpenCode's settings from the daemon's environment are kept, unless the session has its own", async () => {
  testOutside({ OPENCODE_CONFIG_CONTENT: '{"model":"daemon"}' });
  cpSync(fileURLToPath(new URL("../../seal", import.meta.url)), path.join(outside().usualPluginDir, "seal"), { recursive: true });
  const modelOf = async (env: object | undefined) => JSON.parse((await sealedLaunch({ provider: "opencode", env } as never)).env.OPENCODE_CONFIG_CONTENT).model;
  assert.deepEqual([await modelOf({}), await modelOf(undefined), await modelOf({ OPENCODE_CONFIG_CONTENT: '{"model":"own"}' })], ["daemon", "daemon", "own"]);
});
