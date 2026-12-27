import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ROUTER_SETTINGS, type RouterSettings } from "../../shared/policy.ts";
import type { RouterProfile } from "../../shared/route.ts";
import { normalizeUsageReports } from "../usage/normalize.ts";
import { planReroute } from "./reroute.ts";
import { listsOf, type RolesByCategory } from "./test-fixtures.ts";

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
    requireOtherPool: true,
    requireModel: true,
  });
  assert.equal(plan.kind, "move");
  if (plan.kind === "move") {
    assert.equal(plan.target.model, "gemini-4-neon");
    assert.equal(plan.violation.summary, "weekly quota <= 20%");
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
    requireOtherPool: true,
    requireModel: true,
  });
  assert.equal(plan.kind, "no-target");

  const allowNull = planReroute({
    profiles: onlyNullOther,
    usage: USAGE,
    settings,
    provider: "antigravity",
    model: "claude-opus-5-5",
    requireOtherPool: true,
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
    requireOtherPool: true,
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
    requireOtherPool: true,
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
      profiles: [profile], usage: USAGE, settings, provider: "claude", model: "claude-opus-5-5", requireOtherPool: true, requireModel: true, readOnly,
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
      requireOtherPool: true, requireModel: true, category,
    });
    return plan.kind === "move" ? plan.target.profileId : plan.kind;
  };
  assert.equal(move("claude_opus", "orche"), "claude_opus");
  // The only orche profile is the exhausted chat itself: priority order of the primary profiles.
  assert.equal(move("agy_claude", "orche"), "agy_neon");
  // A reroute that is not the user's chat never lands on an orche-only profile, even when no other is left.
  const plan = planReroute({
    profiles: [profiles[1], profiles[2]], usage: USAGE, settings: settings("claude_opus"), provider: "antigravity", model: "claude-opus-5-5",
    requireOtherPool: true, requireModel: true,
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
    requireOtherPool: true, requireModel: true, readOnly: true, category: "orche",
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
      profiles: PROFILES, usage: USAGE, settings: settings(roles), provider: "antigravity", model: "claude-opus-5-5", requireOtherPool: false,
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
    const plan = planReroute({ profiles, usage: USAGE, settings, provider: "claude", model: "claude-opus-5-5", requireOtherPool: true, requireModel: true, asks, category: "orche" });
    return plan.kind === "move" ? [plan.target.profileId, plan.target.modeId] : plan.kind;
  };
  assert.deepEqual(target(["oc"], false), ["oc", "build"]);
  assert.equal(target(["oc"], true), "no-target");
  assert.deepEqual(target(["agy_neon"], false), ["agy_neon", "full-access"]);
  assert.deepEqual(target(["oc", "agy_neon"], true), ["agy_neon", "default"]);
});
