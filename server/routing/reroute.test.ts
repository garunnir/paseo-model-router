import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ROUTER_SETTINGS, type RouterSettings } from "../../shared/policy.ts";
import type { RouterProfile } from "../../shared/route.ts";
import { normalizeUsageReports } from "../usage/normalize.ts";
import { planReroute, type PlanRerouteInput } from "./reroute.ts";
import { listsOf, makeCliUsage, NOW, PROFILES as STAFF, type RolesByCategory } from "./test-fixtures.ts";

const PROFILES: RouterProfile[] = [
  {
    id: "agy_claude",
    name: "Claude Opus (AGY)",
    provider: "antigravity",
    model: "claude-opus-5-5",
    modeId: "full-access",
    thinkingOptionId: "high",
  },
  {
    id: "agy_neon",
    name: "Gemini 4 Neon",
    provider: "antigravity",
    model: "gemini-4-neon",
    modeId: "full-access",
    thinkingOptionId: "high",
  },
  {
    id: "null_model_profile",
    name: "Default Provider",
    provider: "claude",
    model: null,
    modeId: "bypassPermissions",
    thinkingOptionId: null,
  },
];

const USAGE = normalizeUsageReports([
  {
    sourceId: "antigravity",
    fetchedAt: "2026-12-19T00:00:00.000Z",
    report: {
      status: "available",
      windows: [
        { id: "3p-5h", label: "3p 5h", remainingPct: 100 },
        { id: "3p-weekly", label: "3p Weekly", remainingPct: 10 },
        { id: "gemini-5h", label: "Gemini 5h", remainingPct: 90 },
        { id: "gemini-weekly", label: "Gemini Weekly", remainingPct: 80 },
      ],
    },
  },
  {
    sourceId: "claude",
    fetchedAt: "2026-12-19T00:00:00.000Z",
    report: {
      status: "available",
      windows: [
        { id: "five_hour", label: "5h", remainingPct: 100 },
        { id: "weekly", label: "Weekly", remainingPct: 95 },
      ],
    },
  },
]);

test("planReroute moves across Antigravity pools when 3p hits weekly floor", () => {
  const settings: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    quotaThresholdsByPool: { "antigravity:3p": { weekly: 20 } },
  };
  const plan = planReroute({
    profiles: PROFILES,
    usage: USAGE,
    settings,
    provider: "antigravity",
    model: "claude-sonnet-5-5",
    floor: true, requireOtherPool: true,
    requireModel: true,
  });
  assert.equal(plan.kind, "move");
  if (plan.kind === "move") {
    assert.equal(plan.target.model, "gemini-4-neon");
    assert.equal(plan.cause.summary, "weekly quota <= 20%");
  }
});

test("planReroute skips null-model targets when requireModel is true", () => {
  const settings: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    quotaThresholdsByPool: { "antigravity:3p": { weekly: 20 } },
  };
  const onlyNullOther = [PROFILES[0], PROFILES[2]];
  const plan = planReroute({
    profiles: onlyNullOther,
    usage: USAGE,
    settings,
    provider: "antigravity",
    model: "claude-opus-5-5",
    floor: true, requireOtherPool: true,
    requireModel: true,
  });
  assert.equal(plan.kind, "no-target");

  const allowNull = planReroute({
    profiles: onlyNullOther,
    usage: USAGE,
    settings,
    provider: "antigravity",
    model: "claude-opus-5-5",
    floor: true, requireOtherPool: true,
    requireModel: false,
  });
  assert.equal(allowNull.kind, "move");
});

test("planReroute returns ok when quota is healthy and no-target when only emergency fallback remains", () => {
  const okPlan = planReroute({
    profiles: PROFILES,
    usage: USAGE,
    settings: DEFAULT_ROUTER_SETTINGS,
    provider: "antigravity",
    model: "gemini-4-neon",
    floor: true, requireOtherPool: true,
    requireModel: true,
  });
  assert.equal(okPlan.kind, "ok");

  const allExhausted: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    quotaThresholds: { fiveHour: 99, weekly: 99 },
  };
  const noTarget = planReroute({
    profiles: PROFILES,
    usage: USAGE,
    settings: allExhausted,
    provider: "antigravity",
    model: "claude-opus-5-5",
    floor: true, requireOtherPool: true,
    requireModel: true,
  });
  assert.equal(noTarget.kind, "no-target");
});

test("planReroute never escalates a readOnly (plan) session into a non-plan target", () => {
  const settings: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    blockedProviders: [],
    unknownUsagePolicy: "allow",
    quotaThresholdsByPool: { claude: { weekly: 99 } },
  };
  const codex: RouterProfile = { id: "codex", name: "Codex", provider: "codex", model: "gpt-6-luna", modeId: "full-access", thinkingOptionId: null };
  const targetMode = (profile: RouterProfile, readOnly: boolean) => {
    const plan = planReroute({
      profiles: [profile], usage: USAGE, settings, provider: "claude", model: "claude-opus-5-5", floor: true, requireOtherPool: true, requireModel: true, readOnly,
    });
    return plan.kind === "move" ? plan.target.modeId : plan.kind;
  };
  assert.equal(targetMode(codex, false), "full-access");
  assert.equal(targetMode(codex, true), "no-target");
  assert.equal(targetMode(PROFILES[1], true), "plan");
});

test("planReroute for the user's chat moves to an orche profile first, else as a primary request would", () => {
  const profiles: RouterProfile[] = [
    PROFILES[1],
    { id: "claude_opus", name: "Claude Opus", provider: "claude", model: "claude-opus-5-6", modeId: "auto", thinkingOptionId: "high" },
    PROFILES[0],
  ];
  const settings = (chat: string): RouterSettings => ({
    ...DEFAULT_ROUTER_SETTINGS,
    quotaThresholdsByPool: { "antigravity:3p": { weekly: 20 } },
    entries: listsOf(Object.fromEntries(profiles.map((p) => [p.id, { [p.id === chat ? "orche" : "dev"]: ["primary"] }]))),
  });
  const move = (chat: string, category?: "orche") => {
    const plan = planReroute({
      profiles, usage: USAGE, settings: settings(chat), provider: "antigravity", model: "claude-opus-5-5",
      floor: true, requireOtherPool: true, requireModel: true, category,
    });
    return plan.kind === "move" ? plan.target.profileId : plan.kind;
  };
  assert.equal(move("claude_opus", "orche"), "claude_opus");
  // The only orche profile is the exhausted chat itself: priority order of the primary profiles.
  assert.equal(move("agy_claude", "orche"), "agy_neon");
  // A reroute that is not the user's chat never lands on an orche-only profile, even when no other is left.
  const plan = planReroute({
    profiles: [profiles[1], profiles[2]], usage: USAGE, settings: settings("claude_opus"), provider: "antigravity", model: "claude-opus-5-5",
    floor: true, requireOtherPool: true, requireModel: true,
  });
  assert.equal(plan.kind, "no-target");
});

test("planReroute looks past any number of candidates that cannot take the session", () => {
  const codex = Array.from({ length: 6 }, (_, i): RouterProfile => ({
    id: `codex_${i}`, name: `Codex ${i}`, provider: "codex", model: `gpt-6-luna-${i}`, modeId: "full-access", thinkingOptionId: null,
  }));
  const planCapable: RouterProfile = { id: "oc_plan", name: "Plan capable", provider: "opencode", model: "vendor/model", modeId: "plan", thinkingOptionId: null };
  const settings: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    blockedProviders: [],
    unknownUsagePolicy: "allow",
    quotaThresholdsByPool: { claude: { weekly: 99 } },
    entries: listsOf({ ...Object.fromEntries(codex.map((p) => [p.id, { orche: ["primary"] }])), [planCapable.id]: { dev: ["primary"] } }),
  };
  const plan = planReroute({
    profiles: [...codex, planCapable], usage: USAGE, settings, provider: "claude", model: "claude-opus-5-5",
    floor: true, requireOtherPool: true, requireModel: true, readOnly: true, category: "orche",
  });
  assert.equal(plan.kind === "move" ? plan.target.profileId : plan.kind, "oc_plan");
});

test("planReroute keeps a new agent in the category its model is there for", () => {
  const settings = (roles: Record<string, RolesByCategory>): RouterSettings => ({
    ...DEFAULT_ROUTER_SETTINGS,
    quotaThresholdsByPool: { "antigravity:3p": { weekly: 99 } },
    entries: listsOf(Object.fromEntries(PROFILES.map((p) => [p.id, roles[p.id] ?? {}]))),
  });
  const target = (roles: Parameters<typeof settings>[0]) => {
    const plan = planReroute({
      profiles: PROFILES, usage: USAGE, settings: settings(roles), provider: "antigravity", model: "claude-opus-5-5", floor: true, requireOtherPool: false,
    });
    return plan.kind === "move" ? plan.target.profileId : plan.kind;
  };
  assert.equal(target({ agy_claude: { art: ["primary"] }, agy_neon: { dev: ["primary"] } }), "no-target");
  assert.equal(target({ agy_claude: { art: ["primary"] }, agy_neon: { dev: ["primary"] }, null_model_profile: { art: ["light"] } }), "null_model_profile");
  assert.equal(target({ agy_claude: { art: ["primary"], dev: ["light"] }, agy_neon: { dev: ["primary"] } }), "agy_neon");
});

test("planReroute gives a session that asks before it writes the mode that asks, and passes over a provider without one", () => {
  const opencode: RouterProfile = { id: "oc", name: "OpenCode", provider: "opencode", model: "x/y", modeId: "build", thinkingOptionId: null };
  const target = (ids: string[], asks: boolean) => {
    const profiles = [opencode, ...PROFILES].filter(({ id }) => ids.includes(id));
    const settings: RouterSettings = {
      ...DEFAULT_ROUTER_SETTINGS,
      blockedProviders: [],
      unknownUsagePolicy: "allow",
      quotaThresholdsByPool: { claude: { weekly: 99 } },
      entries: listsOf(Object.fromEntries(profiles.map(({ id }) => [id, { orche: ["primary"] }]))),
    };
    const plan = planReroute({ profiles, usage: USAGE, settings, provider: "claude", model: "claude-opus-5-5", floor: true, requireOtherPool: true, requireModel: true, asks, category: "orche" });
    return plan.kind === "move" ? [plan.target.profileId, plan.target.modeId] : plan.kind;
  };
  assert.deepEqual(target(["oc"], false), ["oc", "build"]);
  assert.equal(target(["oc"], true), "no-target");
  assert.deepEqual(target(["agy_neon"], false), ["agy_neon", "full-access"]);
  assert.deepEqual(target(["oc", "agy_neon"], true), ["agy_neon", "default"]);
});

// Neon on two providers and Carbon beside it on one, as `test-fixtures.ts` has them.
const plentiful = makeCliUsage({ agy3p5h: 90, agy3pWk: 90, agyGem5h: 90, agyGemWk: 90, claude5h: 90, claudeWk: 90 });
const everywhereOn = (ids: string[]) => listsOf(Object.fromEntries(STAFF.map(({ id }) => [id, ids.includes(id) ? { dev: ["primary"], orche: ["primary"] } : {}])));
const leave = (on: string[], from: { provider: string; model: string | null }, rest: Partial<PlanRerouteInput> = {}) => {
  const { settings, ...others } = rest;
  const plan = planReroute({
    profiles: STAFF, usage: plentiful, floor: false, requireOtherPool: true, requireModel: true, nowMs: NOW, ...from, ...others,
    settings: { ...DEFAULT_ROUTER_SETTINGS, blockedProviders: [], unknownUsagePolicy: "allow", entries: everywhereOn(on), ...settings },
  });
  return plan.kind === "ok" ? "ok" : [plan.cause.kind, plan.kind === "move" ? plan.target.profileId : null];
};
const agy = (model: string) => ({ provider: "antigravity", model });
const OPENCODE_NEON = { provider: "opencode", model: "google-ai-plan/gemini-4-neon" };

test("planReroute leaves a model that is off everywhere, also when nobody knows its usage", () => {
  // OpenCode reports no usage, and the floor is not asked about.
  assert.deepEqual(leave(["agy_neon"], OPENCODE_NEON), ["off", "agy_neon"]);
  assert.deepEqual(leave(["agy_neon"], OPENCODE_NEON, { floor: true }), ["off", "agy_neon"]);
  assert.equal(leave(["opencode_neon"], OPENCODE_NEON), "ok");
});

test("planReroute leaves a model alone that is on in one category, and one no profile runs unless its provider is off", () => {
  const artOnly = { ...DEFAULT_ROUTER_SETTINGS, entries: listsOf({ agy_neon: { art: ["primary"] }, agy_carbon: { dev: ["primary"] } }) };
  assert.equal(leave([], agy("gemini-4-neon"), { settings: artOnly, category: "dev" }), "ok");
  assert.equal(leave(["agy_carbon"], agy("gemini-9-unlisted")), "ok");
  assert.deepEqual(leave(["direct_claude"], agy("gemini-9-unlisted"), { disabledProviders: ["Antigravity"] }), ["provider-disabled", "direct_claude"]);
  assert.deepEqual(
    leave(["direct_claude"], agy("gemini-9-unlisted"), { settings: { ...DEFAULT_ROUTER_SETTINGS, blockedProviders: ["Antigravity"], entries: everywhereOn(["direct_claude"]) } }),
    ["provider-blocked", "direct_claude"],
  );
});

test("planReroute takes the same employee on another provider before the order of the category, at the floor too", () => {
  // The order of the fixture: agy_claude, direct_claude, agy_neon, agy_carbon, codex_luna, opencode_neon.
  assert.deepEqual(leave(["agy_claude", "agy_carbon", "agy_neon"], OPENCODE_NEON), ["off", "agy_neon"]);
  assert.deepEqual(leave(["agy_claude", "agy_carbon"], OPENCODE_NEON), ["off", "agy_claude"]);
  const gemini = { usage: makeCliUsage({ agy3p5h: 90, agy3pWk: 90, agyGem5h: 1, agyGemWk: 90, claude5h: 90, claudeWk: 90 }), floor: true };
  assert.deepEqual(leave(["agy_claude", "agy_neon", "opencode_neon"], agy("gemini-4-neon"), gemini), ["at-floor", "opencode_neon"]);
  assert.deepEqual(leave(["agy_claude", "agy_neon"], agy("gemini-4-neon"), gemini), ["at-floor", "agy_claude"]);
});

test("planReroute may stay in the pool of a model that is off, and never does at a floor", () => {
  assert.deepEqual(leave(["agy_carbon"], agy("gemini-4-neon")), ["off", "agy_carbon"]);
  const gemini = makeCliUsage({ agy3p5h: 90, agy3pWk: 90, agyGem5h: 1, agyGemWk: 90, claude5h: 90, claudeWk: 90 });
  assert.deepEqual(leave(["agy_neon", "agy_carbon"], agy("gemini-4-neon"), { usage: gemini, floor: true }), ["at-floor", null]);
  // Without the floor the same chat stays, and one that is off finds nobody but models at theirs.
  assert.equal(leave(["agy_neon", "agy_carbon"], agy("gemini-4-neon"), { usage: gemini }), "ok");
  assert.deepEqual(leave(["agy_carbon"], agy("gemini-4-neon"), { usage: gemini }), ["off", null]);
});

test("planReroute off a model that is off gives a reader or a held chat no more than it had, not even for the same employee", () => {
  assert.deepEqual(leave(["agy_neon"], OPENCODE_NEON, { readOnly: true }), ["off", "agy_neon"]);
  assert.deepEqual(leave(["opencode_neon", "direct_claude"], agy("gemini-4-neon"), { readOnly: true }), ["off", "direct_claude"]);
  assert.deepEqual(leave(["opencode_neon"], agy("gemini-4-neon"), { readOnly: true }), ["off", null]);
  assert.deepEqual(leave(["opencode_neon", "direct_claude"], agy("gemini-4-neon"), { asks: true }), ["off", "direct_claude"]);
  assert.deepEqual(leave(["opencode_neon"], agy("gemini-4-neon"), { asks: true }), ["off", null]);
});
