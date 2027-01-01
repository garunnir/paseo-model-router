// The RPCs as another plugin gets them: what goes in and comes out is JSON, checked against the contract.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, it } from "node:test";
import { DEFAULT_ROUTER_SETTINGS, ROUTER_SETTINGS_VERSION, type RouterSettings, ruleLists } from "../shared/policy.ts";
import { answerPlugins } from "./for-plugins.ts";
import { PROFILES } from "./routing/test-fixtures.ts";
import { testOutside } from "./test-folder.ts";
import { createSharedUsage } from "./usage/shared-usage.ts";

const REFRESH = "paseo usage --json --refresh";
let refreshed: () => Promise<string>;
const { home, asked } = testOutside(undefined, async () => ({ stdout: await refreshed() }));
const policyFile = path.join(home, "plugin-settings", "model-router", "policy.json");
const save = (values: Partial<RouterSettings>) => {
  mkdirSync(path.dirname(policyFile), { recursive: true });
  writeFileSync(policyFile, JSON.stringify({ version: ROUTER_SETTINGS_VERSION, values: { ...DEFAULT_ROUTER_SETTINGS, blockedProviders: [], ...values } }));
};
const PROVIDERS = [...new Set(PROFILES.map(({ provider }) => provider))];
const WINDOWS = ["3p-5h", "3p-weekly", "gemini-5h", "gemini-weekly", "five_hour", "weekly"];
const left = (remainingPct: number) => ({ status: "available", windows: WINDOWS.map((id) => ({ id, label: id, remainingPct })) });

function start(ids: string[], now = () => 0) {
  const world = { reads: 0, usage: async (): Promise<unknown> => ({ providers: PROVIDERS.map((providerId) => ({ providerId, ...left(90) })) }) };
  const paseo = {
    config: { get: async () => ({ config: { agentProfiles: PROFILES.filter(({ id }) => ids.includes(id)) } }) },
    providers: { listUsage: () => (world.reads++, world.usage()) },
  };
  const handlers: Record<string, (input: unknown) => Promise<any>> = {};
  answerPlugins({ handle: ({ name, input: asks, output }: any, handler: any) => {
    handlers[name] = async (input) => output.parse(JSON.parse(JSON.stringify(await handler(asks.parse(JSON.parse(JSON.stringify(input))), { paseo }))));
  } } as never, createSharedUsage(now));
  return { world, call: (name: string, input: object = {}) => handlers[name](input) };
}

beforeEach(() => {
  asked.length = 0;
  refreshed = async () => JSON.stringify(PROVIDERS.map((sourceId) => ({ sourceId, fetchedAt: "2026-12-30T02:00:00.000Z", refresh: "manual", report: left(50) })));
  save({});
});

describe("what other plugins ask", () => {
  it("a reviewer, one who goes on, the assistant's model and its candidates", async () => {
    const { call } = start(["direct_claude", "agy_carbon"]);
    const carbon = { provider: "antigravity/gemini-4-carbon", settings: { modeId: "plan", thinkingOptionId: "high" }, labels: { mr: "dev:reviewer" } };
    assert.deepEqual(await call("pick.reviewer", { reviewOf: "claude/claude-opus-5-5" }), { launch: carbon, independent: true });
    const next = await call("pick.fallback", { labels: { mr: "dev:delegated", own: "1" }, spent: ["claude/claude-opus-5-5"] });
    assert.deepEqual([next.launch.provider, next.launch.labels], [carbon.provider, { mr: "dev:delegated", own: "1" }]);
    assert.deepEqual(await call("pick.fallback", { labels: { mr: "dev:reviewer" }, spent: ["antigravity/gemini-4-carbon"], reviewOf: "claude/claude-opus-5-5" }), { launch: null });
    const { launch, warnings } = await call("pick.assistant");
    const { candidates } = await call("pick.candidates");
    assert.deepEqual([launch.provider, launch.labels, warnings], [`${candidates[0].provider}/${candidates[0].model}`, {}, []]);
    assert.deepEqual(candidates.map(({ rank, eligible, shortWindow }: any) => [rank, eligible, shortWindow]), [[0, true, "observed"], [1, true, "observed"]]);
  });
  it("the models for a draft are all that may do development work, in the user's order", async () => {
    const { call } = start(["direct_claude", "agy_carbon", "codex_luna"]);
    save({ entries: ruleLists({ dev: [{ profileId: "agy_carbon", enabled: true, roles: ["primary"] }, { profileId: "direct_claude", enabled: true, roles: ["primary"] }, { profileId: "codex_luna", enabled: false, roles: ["primary"] }] }) });
    const { launches } = await call("pick.draft");
    assert.deepEqual(launches.map(({ provider }: any) => provider), ["antigravity/gemini-4-carbon", "claude/claude-opus-5-5"]);
    // The policy is the one saved now.
    save({ blockedProviders: ["antigravity"], entries: ruleLists({ dev: [{ profileId: "codex_luna", enabled: false, roles: [] }] }) });
    assert.deepEqual((await call("pick.draft")).launches.map(({ provider }: any) => provider), ["claude/claude-opus-5-5"]);
  });
  it("nobody is an answer; what cannot be read is an error", async () => {
    const { call, world } = start([]);
    assert.deepEqual(await call("pick.reviewer", { reviewOf: "claude/claude-opus-5-5" }), { launch: null, independent: false });
    const { launch, warnings } = await call("pick.assistant");
    assert.deepEqual([launch, warnings.length], [null, 1]);
    assert.deepEqual((await call("pick.draft")).launches, []);
    writeFileSync(policyFile, "{ broken");
    await assert.rejects(call("pick.reviewer", { reviewOf: "claude/x" }), /policy unavailable/);
    save({});
    const down = start(["direct_claude"]);
    down.world.usage = async () => { throw new Error("no usage"); };
    for (const [name, input] of [["pick.reviewer", { reviewOf: "claude/x" }], ["usage.read", {}]] as const) await assert.rejects(down.call(name, input), /no usage/);
    assert.equal(world.reads, 1);
  });
});

describe("the usage they share", () => {
  it("is read once for all who ask within 10 seconds", async () => {
    let now = 0;
    const { call, world } = start(["direct_claude"], () => now);
    await Promise.all([call("usage.read"), call("pick.draft"), call("pick.candidates"), call("pick.reviewer", { reviewOf: "codex/x" })]);
    now = 9_999;
    const { refreshed: anew, providers } = await call("usage.read");
    assert.deepEqual([anew, providers.length, world.reads, asked], [false, PROVIDERS.length, 1, []]);
    now = 10_000;
    await call("usage.read");
    assert.equal(world.reads, 2);
  });
  it("a refresh is one process for all who ask meanwhile, those of another instance too, and is kept", async () => {
    const one = start(["direct_claude"]);
    const other = start(["direct_claude"]);
    const plain = one.call("usage.read");
    const answers = await Promise.all([one.call("usage.read", { refresh: true }), one.call("pick.candidates", { refresh: true }), other.call("usage.read", { refresh: true }), one.call("usage.read")]);
    assert.deepEqual(asked, [REFRESH]);
    assert.deepEqual([answers[0].refreshed, answers[2].refreshed, answers[3].refreshed, (await plain).refreshed], [true, true, true, false]);
    assert.deepEqual([answers[1].candidates[0].observedAt, answers[1].candidates[0].windows[0].remainingPct], ["2026-12-30T02:00:00.000Z", 50]);
    // The plain reading, ended later or not, does not take its place.
    assert.equal((await one.call("usage.read")).providers[0].windows[0].remainingPct, 50);
    await one.call("usage.read", { refresh: true });
    assert.deepEqual([asked.length, one.world.reads], [2, 1]);
  });
  it("a pick that an old reading keeps somebody from has the providers asked anew, once a minute at most", async () => {
    let now = 0;
    const { call, world } = start(["direct_claude"], () => now);
    const spent = (ageMs: number) => async () => ({ providers: [{ providerId: "claude", fetchedAt: new Date(Date.now() - ageMs).toISOString(), ...left(0) }] });
    const launch = async (ask = call) => Boolean((await ask("pick.fallback", { labels: { mr: "dev:delegated" }, spent: [] })).launch);
    const recent = start(["direct_claude"]);
    recent.world.usage = spent(30_000);
    assert.deepEqual([await launch(recent.call), asked], [false, []]);
    world.usage = spent(90_000);
    refreshed = async () => JSON.stringify([{ sourceId: "claude", fetchedAt: new Date(Date.now() - 80_000).toISOString(), report: left(50) }]);
    now = 20_000;
    // Who reads the candidates decides by itself when to ask anew.
    await call("pick.candidates");
    assert.deepEqual(asked, []);
    assert.deepEqual([await launch(), await launch(), asked], [true, true, [REFRESH]]);
    // Spent again since, and nobody can be asked.
    world.usage = spent(61_000);
    refreshed = async () => { throw new Error("timed out"); };
    now = 90_000;
    assert.deepEqual([await launch(), await launch(), asked.length], [false, false, 2]);
  });
  it("what was read of a provider after the last asking is not undone by it", async () => {
    const { call, world } = start(["direct_claude", "codex_luna"]);
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();
    const old = { providerId: "claude", fetchedAt: at(-120_000), ...left(0) };
    // Claude says nothing new when asked; Codex has 80 % then, and is spent by the next reading.
    refreshed = async () => JSON.stringify([{ sourceId: "claude", fetchedAt: old.fetchedAt, report: left(0) }, { sourceId: "codex", fetchedAt: at(0), report: left(80) }]);
    world.usage = async () => ({ providers: [old, { providerId: "codex", fetchedAt: at(-120_000), ...left(0) }] });
    const next = async () => (await call("pick.fallback", { labels: { mr: "dev:delegated" }, spent: [] })).launch?.provider ?? null;
    assert.equal(await next(), "codex/gpt-6-luna");
    refreshed = async () => JSON.stringify([{ sourceId: "claude", fetchedAt: old.fetchedAt, report: left(0) }, { sourceId: "codex", fetchedAt: at(1_000), report: left(0) }]);
    await call("usage.read", { refresh: true });
    assert.deepEqual([await next(), asked.length], [null, 2]);
  });
  it("an asking that brings older figures of a provider undoes its newer ones for nobody", async () => {
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();
    const [claude, codexNow] = [{ fetchedAt: at(-120_000), ...left(0) }, { fetchedAt: at(0), ...left(0) }];
    refreshed = async () => JSON.stringify([{ sourceId: "claude", fetchedAt: claude.fetchedAt, report: left(0) }, { sourceId: "codex", fetchedAt: at(-90_000), report: left(80) }]);
    let now = 0;
    const { call, world } = start(["direct_claude", "codex_luna"], () => now);
    world.usage = async () => ({ providers: [{ providerId: "claude", ...claude }, { providerId: "codex", ...codexNow }] });
    const next = async () => (await call("pick.fallback", { labels: { mr: "dev:delegated" }, spent: [] })).launch;
    const codexLeft = async (input = {}) => (await call("usage.read", input)).providers.find(({ providerId }: any) => providerId === "codex").windows[0].remainingPct;
    assert.deepEqual([await next(), await next(), asked], [null, null, [REFRESH]]);
    // Nor for who reads what is kept, waits for the same asking, or reads Paseo's own figures later.
    assert.deepEqual([await codexLeft(), ...(await Promise.all([codexLeft({ refresh: true }), codexLeft()]))], [0, 0, 0]);
    world.usage = async () => ({ providers: [{ providerId: "claude", ...claude }, { providerId: "codex", fetchedAt: at(-90_000), ...left(80) }] });
    now = 20_000;
    assert.deepEqual([await codexLeft(), await next()], [0, null]);
  });
  it("a refresh that fails is answered with Paseo's last figures and says so", async () => {
    refreshed = async () => { throw new Error("timed out"); };
    const { call, world } = start(["direct_claude"]);
    const { refreshed: anew, providers } = await call("usage.read", { refresh: true });
    assert.deepEqual([anew, providers.length, world.reads], [false, PROVIDERS.length, 1]);
  });
  it("a reading that failed is not kept", async () => {
    const { call, world } = start(["direct_claude"]);
    const { usage } = world;
    world.usage = async () => { throw new Error("no usage"); };
    await assert.rejects(call("usage.read"));
    world.usage = usage;
    assert.equal((await call("usage.read")).providers.length, PROVIDERS.length);
  });
});
