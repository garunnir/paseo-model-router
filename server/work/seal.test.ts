import assert from "node:assert/strict";
import { cpSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CATEGORIES } from "../../shared/policy.ts";
import { type Audience, sessionOf } from "../../shared/session-category.ts";
import { outside } from "../outside.ts";
import { testOutside } from "../test-folder.ts";
import { isSealed, sealedLaunch } from "./seal.ts";
import blocked from "./sealed-tools.json" with { type: "json" };

testOutside();
const seal = path.join(outside().usualPluginDir, "seal");
cpSync(fileURLToPath(new URL("../../seal", import.meta.url)), seal, { recursive: true });

const launch = (request: object) => sealedLaunch({ provider: "claude", env: {}, ...request } as never);
const configOf = async (own?: string) => JSON.parse((await launch({ provider: "opencode", env: own === undefined ? {} : { OPENCODE_CONFIG_CONTENT: own } })).env.OPENCODE_CONFIG_CONTENT);

describe("the seal", () => {
  it("is on every orchestrator, whoever it answers to, and on nobody else", () => {
    const audiences: Audience[] = ["root", "delegated", "reviewer", "reader", "helper", "queue", "none"];
    for (const audience of audiences) {
      for (const category of CATEGORIES) {
        assert.equal(isSealed(sessionOf(audience, category)), category === "orche" && audience !== "none", `${audience} ${category}`);
      }
    }
    assert.equal(isSealed({ ...sessionOf("root", "orche"), purpose: "history" }), false);
  });
  it("marks the environment and keeps what is in it, and a wrap", async () => {
    for (const provider of ["claude", "codex", "antigravity"]) {
      assert.deepEqual(await launch({ provider, env: { A: "1" } }), { env: { A: "1", MODEL_ROUTER_SEAL: "1" }, wrap: undefined });
      assert.deepEqual((await launch({ provider, wrap: ["/w"] })).wrap, ["/w"]);
    }
  });
  it("names the result file of a session of the queue, and of no other", async () => {
    const resultOf = async (labels: object) => (await launch({ labels })).env.MODEL_ROUTER_SEAL_RESULT;
    assert.equal(await resultOf({ "sq.run": "20261231-01", "sq.sid": "a.2" }), path.join(outside().gameRepo, "Logs", "session-queue", "20261231-01", "a.2.result.json"));
    for (const labels of [{}, { "sq.run": "r" }, { "sq.run": "..", "sq.sid": "a" }, { "sq.run": "r", "sq.sid": "x/../a" }]) assert.equal(await resultOf(labels), undefined);
  });
  it("gives OpenCode every denial of the list twice, as a permission and as a policy, and a server of its own", async () => {
    const { permissions, policies } = await configOf();
    const names = permissions.map((rule: any) => rule.action);
    for (const name of ["shell", "paseo_create_terminal", "paseo_update_agent", "paseo_browser_evaluate", "chrome?devtools_evaluate_script", "blender_*", "unity?mcp_*"]) assert.ok(names.includes(name), name);
    const listed = Object.values(blocked.mcp).reduce((count, tools) => count + (typeof tools === "string" ? 1 : tools.length), 1);
    assert.equal(names.length, listed);
    assert.deepEqual(permissions, names.map((action: string) => ({ action, resource: "*", effect: "deny" })));
    assert.deepEqual(policies, names.map((action: string) => ({ action: "tool.use", resource: `${action}:*`, effect: "deny" })));
    assert.deepEqual((await launch({ provider: "OpenCode" })).wrap, [outside().nodeBin, path.join(seal, "exec-wrap.mjs")]);
    assert.deepEqual((await launch({ provider: "opencode", wrap: ["/w"] })).wrap, ["/w"]);
  });
  it("puts them after the rules that are there, of which the last that fits wins, and keeps all else", async () => {
    const rule = { action: "shell", resource: "git *", effect: "allow" };
    const policy = { action: "tool.use", resource: "*", effect: "allow" };
    const own = { model: "m", permission: { bash: "allow" }, agents: { build: { permissions: [rule] } }, permissions: [rule], policies: [policy] };
    const { permissions, policies, ...rest } = await configOf(JSON.stringify(own));
    assert.deepEqual(rest, { model: "m", permission: own.permission, agents: own.agents });
    assert.deepEqual([permissions[0], policies[0]], [rule, policy]);
    assert.deepEqual([permissions.slice(1), policies.slice(1)], [(await configOf()).permissions, (await configOf()).policies]);
  });
  it("does not open a session whose settings it cannot read", async () => {
    for (const own of ["{ broken", "[]", "1", "null", '"x"', '{"permissions":{"shell":"allow"}}', '{"policies":"x"}']) await assert.rejects(configOf(own), /JSON|is no list/, own);
    assert.equal((await configOf(" ")).permissions.length > 0, true);
  });
});
