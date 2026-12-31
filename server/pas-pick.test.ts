import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { DEFAULT_ROUTER_SETTINGS, ROUTER_SETTINGS_VERSION, ruleLists } from "../shared/policy.ts";
import { pasPickFallback, pasPickReviewer, readPasCandidates } from "./pas-pick.ts";
import { PROFILES } from "./routing/test-fixtures.ts";
import { testFolder } from "./test-folder.ts";

const home = testFolder();
/** Where Codex is not blocked, as it is until the user says so. */
const open = testFolder();
mkdirSync(path.join(open, "plugin-settings", "model-router"), { recursive: true });
writeFileSync(path.join(open, "plugin-settings", "model-router", "policy.json"), JSON.stringify({ version: ROUTER_SETTINGS_VERSION, values: { ...DEFAULT_ROUTER_SETTINGS, blockedProviders: [] } }));
/** Only the profiles named, each provider with all of its quota or none. */
const host = (ids: string[], spent: string[] = []) => ({
  config: { get: async () => ({ config: { agentProfiles: PROFILES.filter(({ id }) => ids.includes(id)).map((p) => (p.id === "agy_neon" ? { ...p, options: { auto_accept: true, other: 1 } } : p)) } }) },
  providers: { listUsage: async () => ({ providers: [...new Set(PROFILES.map(({ provider }) => provider))].map((providerId) => ({
    providerId, status: "available", windows: ["3p-5h", "3p-weekly", "gemini-5h", "gemini-weekly", "five_hour", "weekly"].map((id) => ({ id, label: id, remainingPct: spent.includes(providerId) ? 0 : 90 })),
  })) }) },
}) as never;

test("a reviewer is of another model family, reads only, and carries the reviewer label", async () => {
  assert.deepEqual(await pasPickReviewer(host(["direct_claude", "agy_carbon"]), home, "claude/claude-opus-5-5"), {
    launch: { provider: "antigravity/gemini-4-carbon", settings: { modeId: "plan", thinkingOptionId: "high" }, labels: { mr: "dev:reviewer" } },
    independent: true,
  });
  // The provider is another one, the family is not.
  const same = await pasPickReviewer(host(["direct_claude"]), home, "antigravity/claude-opus-5-5");
  assert.deepEqual([same?.launch.provider, same?.launch.settings.modeId, same?.independent], ["claude/claude-opus-5-5", "plan", false]);
});

test("without quota left in another family the pick is not independent, and without profiles there is none", async () => {
  assert.equal((await pasPickReviewer(host(["direct_claude", "agy_carbon"], ["antigravity"]), home, "claude/claude-opus-5-5"))?.independent, false);
  assert.equal(await pasPickReviewer(host([]), home, "claude/claude-opus-5-5"), null);
});

test("a reviewer is not told to accept by itself what it asks", async () => {
  const pick = await pasPickReviewer(host(["agy_neon"]), home, "claude/claude-opus-5-5");
  assert.deepEqual([pick?.launch.provider, pick?.launch.settings.features], ["antigravity/gemini-4-neon", { other: 1 }]);
});

test("work whose provider refused it goes to another pool, with its own labels, and never back to one that refused it", async () => {
  const labels = { mr: "dev:delegated", extra: "1" };
  const all = ["agy_claude", "direct_claude", "agy_carbon", "codex_luna"];
  const next = (spent: string[], ids = all, empty: string[] = []) => pasPickFallback(host(ids, empty), open, { labels, spent });
  const spent = ["claude/claude-opus-5-5"];
  const seen: string[] = [];
  for (let pick = await next(spent); pick; pick = await next(spent)) {
    assert.deepEqual(pick.labels, labels);
    seen.push(pick.provider);
    spent.push(pick.provider);
  }
  // Antigravity has two pools, so one model of each; then nobody is left, though the usage says that all have quota.
  assert.deepEqual([...seen].sort(), ["antigravity/claude-opus-5-5", "antigravity/gemini-4-carbon", "codex/gpt-6-luna"]);
  // At the floor is no quota either.
  assert.equal(await next(["claude/claude-opus-5-5"], ["direct_claude", "codex_luna"], ["codex"]), null);
});

test("work that only reads stays so, and a review stays with another family than the maker's", async () => {
  const pick = (ids: string[], mr: string, reviewOf?: string) => pasPickFallback(host(ids), open, { labels: { mr }, spent: ["opencode/x"], reviewOf });
  assert.deepEqual([(await pick(["direct_claude"], "dev:reader"))?.settings.modeId, (await pick(["direct_claude"], "dev:delegated"))?.settings.modeId], ["plan", "bypassPermissions"]);
  // Codex has no mode that only reads.
  assert.equal(await pick(["codex_luna"], "dev:reader"), null);
  assert.equal(await pick(["direct_claude"], "dev:reviewer", "antigravity/claude-opus-5-5"), null);
  assert.equal((await pick(["direct_claude", "agy_carbon"], "dev:reviewer", "claude/claude-opus-5-5"))?.provider, "antigravity/gemini-4-carbon");
});

const FETCHED = "2026-12-30T01:00:00.000Z";
/** Every profile, the usage as given, and `mine`, a provider of the user's on Claude. */
const candidatesHost = (providers: object[], profiles: object[] = PROFILES) => ({
  config: { get: async () => ({ config: { agentProfiles: profiles, providers: { mine: { extends: "claude" }, opencode: { enabled: false } } } }) },
  providers: { listUsage: async () => ({ fetchedAt: FETCHED, providers }) },
}) as never;
const report = (providerId: string, windows: object[], status = "available") => ({ providerId, status, windows });
const policyFolder = (values: object, urgentPool?: string) => {
  const folder = testFolder();
  mkdirSync(path.join(folder, "plugin-settings", "model-router"), { recursive: true });
  writeFileSync(path.join(folder, "plugin-settings", "model-router", "policy.json"), JSON.stringify({ version: ROUTER_SETTINGS_VERSION, values: { ...DEFAULT_ROUTER_SETTINGS, ...values } }));
  if (urgentPool) {
    mkdirSync(path.join(folder, "plugin-data", "model-router"), { recursive: true });
    writeFileSync(path.join(folder, "plugin-data", "model-router", "urgent.json"), JSON.stringify({ activePoolKey: urgentPool, activatedAt: FETCHED }));
  }
  return folder;
};

test("the assistant's candidates are all profiles in the router's order; a spent or unread quota takes nobody out", async () => {
  const spent = [report("claude", [{ id: "weekly", label: "weekly", remainingPct: 0, resetsAt: "2027-01-02T00:00:00Z" }])];
  const mine = { id: "mine", name: "Mine", provider: "mine", model: "claude-opus-5-5" };
  const list = await readPasCandidates(candidatesHost(spent, [...PROFILES, mine, { ...PROFILES[1], id: "twin" }, { id: "bare", name: "Bare", provider: "claude" }]), policyFolder({
    blockedProviders: ["codex"], entries: ruleLists({ dev: [{ profileId: "agy_carbon", enabled: false, roles: [] }], orche: [{ profileId: "agy_neon", enabled: true, roles: ["primary"] }, { profileId: "direct_claude", enabled: true, roles: ["primary"] }, { profileId: "agy_carbon", enabled: false, roles: [] }] }),
  }));
  assert.equal(list.length, PROFILES.length + 3);
  assert.deepEqual(list.map(({ rank }) => rank), list.map((_, at) => at));
  assert.deepEqual(list.filter(({ eligible }) => eligible).slice(0, 2).map(({ profileId }) => profileId), ["agy_neon", "direct_claude"]);
  const by = Object.fromEntries(list.map((candidate) => [candidate.profileId, candidate]));
  assert.deepEqual(
    ["codex_luna", "opencode_neon", "agy_carbon", "twin", "bare", "direct_claude"].map((id) => [by[id].eligible, by[id].blockedReason]),
    [[false, "provider-blocked"], [false, "provider-disabled"], [false, "off"], [false, "same-model-listed-before"], [false, "no-model"], [true, null]],
  );
  assert.deepEqual([by.mine.baseProvider, by.mine.status, by.mine.observedAt, by.direct_claude.baseProvider, by.direct_claude.observedAt], ["claude", "unreported", null, null, FETCHED]);
  assert.deepEqual([by.direct_claude.windows[0].remainingPct, by.direct_claude.windows[0].resetsAt, by.direct_claude.shortWindow], [0, "2027-01-02T00:00:00Z", "none"]);
});

test("a window that is off, unread, of unknown length or not there is told apart", async () => {
  const of = async (windows: object[], status?: string) => {
    const list = await readPasCandidates(candidatesHost([report("codex", windows, status)], [PROFILES[4]]), open);
    return [list[0].shortWindow, list[0].weeklyWindow];
  };
  const weekly = { id: "weekly", label: "Weekly", remainingPct: 40 };
  assert.deepEqual(await of([weekly, { id: "primary", label: "Primary", remainingPct: 10, durationSeconds: 18_000 }]), ["observed", "observed"]);
  assert.deepEqual(await of([weekly]), ["none", "observed"]);
  assert.deepEqual(await of([weekly, { id: "x-5h", label: "5h (Disabled)" }]), ["disabled", "observed"]);
  assert.deepEqual(await of([weekly, { id: "x-5h", label: "5h" }]), ["unobserved", "observed"]);
  assert.deepEqual(await of([weekly, { id: "unknown_primary", label: "Limit", remainingPct: 5 }]), ["unknown", "observed"]);
  assert.deepEqual(await of([]), ["unknown", "unknown"]);
  assert.deepEqual(await of([weekly], "unavailable"), ["unknown", "unknown"]);
});

test("each Antigravity pool has its own windows, a mobilized pool comes first, and usage the caller read counts", async () => {
  const agy = report("antigravity", [{ id: "gemini-weekly", label: "g", remainingPct: 50 }, { id: "3p-weekly", label: "c", remainingPct: 60 }]);
  const list = await readPasCandidates(candidatesHost([agy]), policyFolder({ blockedProviders: [] }, "antigravity:3p"));
  assert.equal(list[0].profileId, "agy_claude");
  assert.deepEqual(list.filter(({ provider }) => provider === "antigravity").map(({ pool, windows }) => [pool, windows.map(({ id }) => id).join()]).sort(), [
    ["antigravity:3p", "3p-weekly"], ["antigravity:gemini", "gemini-weekly"], ["antigravity:gemini", "gemini-weekly"],
  ]);
  const cli = [{ sourceId: "antigravity", fetchedAt: "2026-12-30T02:00:00.000Z", refresh: "manual", report: { status: "available", windows: [{ id: "3p-weekly", label: "c", remainingPct: 0 }] } }];
  const [first] = (await readPasCandidates(candidatesHost([agy]), open, { usage: cli })).filter(({ pool }) => pool === "antigravity:3p");
  assert.deepEqual([first.observedAt, first.refresh, first.windows[0].remainingPct, first.eligible], ["2026-12-30T02:00:00.000Z", "manual", 0, true]);
});

test("opencode-go shares one quota pool while separating DeepSeek and Grok families for independent review", async () => {
  const ocProfiles = [
    { id: "oc_deepseek", name: "DeepSeek V4.1", provider: "opencode", model: "opencode-go/deepseek-v4.1-flash-fast", modeId: "build", thinkingOptionId: "max", options: { auto_accept: true } },
    { id: "oc_grok", name: "Grok 4.7", provider: "opencode", model: "opencode-go/grok-4.7", modeId: "build", thinkingOptionId: "xhigh", options: { auto_accept: true } },
    { id: "oc_google", name: "Gemini (OpenCode)", provider: "opencode", model: "google-ai-plan/gemini-4-neon", modeId: "build", thinkingOptionId: "default" },
    PROFILES[1], // direct_claude
  ];
  const ocUsage = [
    report("opencode-go", [
      { id: "weekly", label: "Weekly", remainingPct: 100, resetsAt: "2027-01-04T00:00:00Z" },
      { id: "monthly", label: "Monthly", remainingPct: 90, resetsAt: "2027-01-31T11:10:04Z" },
    ]),
    report("claude", [{ id: "weekly", label: "Weekly", remainingPct: 50, resetsAt: "2027-01-03T05:00:00Z" }]),
  ];
  const ocHost = (profiles = ocProfiles, providers = ocUsage) => ({
    config: { get: async () => ({ config: { agentProfiles: profiles, providers: {} } }) },
    providers: { listUsage: async () => ({ fetchedAt: FETCHED, providers }) },
  }) as never;

  const ocPolicy = policyFolder({
    blockedProviders: [],
    entries: ruleLists({
      dev: [
        { profileId: "oc_deepseek", enabled: true, roles: ["primary", "light", "reader"] },
        { profileId: "oc_grok", enabled: true, roles: ["light", "reader"] },
        { profileId: "oc_google", enabled: true, roles: ["primary"] },
        { profileId: "direct_claude", enabled: true, roles: ["primary", "advisor"] },
      ],
    }),
  });

  // DeepSeek work reviewed by Grok on OpenCode -> independent: true, auto_accept stripped for readOnly.
  const reviewDeepSeek = await pasPickReviewer(ocHost([ocProfiles[0], ocProfiles[1]]), ocPolicy, "opencode/opencode-go/deepseek-v4.1-flash-fast");
  assert.deepEqual(reviewDeepSeek, {
    launch: { provider: "opencode/opencode-go/grok-4.7", settings: { modeId: "build", thinkingOptionId: "xhigh" }, labels: { mr: "dev:reviewer" } },
    independent: true,
  });

  // Same-family OpenCode fallback review (only DeepSeek available) -> independent: false.
  const reviewSame = await pasPickReviewer(ocHost([ocProfiles[0]]), ocPolicy, "opencode/opencode-go/deepseek-v4-pro");
  assert.equal(reviewSame?.independent, false);

  // Fallback after opencode-go limit skips OTHER opencode-go models (shared pool) and moves to another pool (claude).
  const fallback = await pasPickFallback(ocHost(), ocPolicy, {
    labels: { mr: "dev:delegated" },
    spent: ["opencode/opencode-go/deepseek-v4.1-flash-fast"],
  });
  assert.equal(fallback?.provider, "claude/claude-opus-5-5");

  // readPasCandidates maps opencode-go/* to pool "opencode-go" with real windows, leaving google-ai-plan/* unreported in pool "opencode".
  const candidates = await readPasCandidates(ocHost(), ocPolicy);
  const by = Object.fromEntries(candidates.map((c) => [c.profileId, c]));
  assert.deepEqual([by.oc_deepseek.pool, by.oc_deepseek.status, by.oc_deepseek.weeklyWindow, by.oc_deepseek.windows.length], ["opencode-go", "available", "observed", 2]);
  assert.deepEqual([by.oc_grok.pool, by.oc_grok.status], ["opencode-go", "available"]);
  assert.deepEqual([by.oc_google.pool, by.oc_google.status, by.oc_google.windows.length], ["opencode", "unreported", 0]);
});

test("the windows OpenCode Go reports are short, weekly and weekly, with their length or without it", async () => {
  const go = [{ id: "oc_grok", name: "Grok 4.7", provider: "opencode", model: "opencode-go/grok-4.7" }];
  const live = [{ id: "rolling", label: "Rolling", remainingPct: 0 }, { id: "weekly", label: "Weekly", remainingPct: 60 }, { id: "monthly", label: "Monthly", remainingPct: 80 }];
  const lengths = [18_000, 604_800, 2_592_000];
  for (const windows of [live, live.map((window, at) => ({ ...window, durationSeconds: lengths[at] }))]) {
    const [candidate] = await readPasCandidates(candidatesHost([report("opencode-go", windows)], go), open);
    assert.equal(candidate.pool, "opencode-go");
    assert.deepEqual(candidate.windows.map(({ id, kind, remainingPct }) => [id, kind, remainingPct]), [["rolling", "short", 0], ["weekly", "weekly", 60], ["monthly", "weekly", 80]]);
    assert.deepEqual([candidate.shortWindow, candidate.weeklyWindow], ["observed", "observed"]);
  }
  // A long window that rolls is still a long one.
  const [long] = await readPasCandidates(candidatesHost([report("opencode-go", [{ id: "rolling", label: "Rolling 7 days", remainingPct: 5 }])], go), open);
  assert.deepEqual([long.windows[0].kind, long.shortWindow], ["weekly", "none"]);
});
