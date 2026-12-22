import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ROUTER_SETTINGS, type RouterProfile, type RouterSettings } from "../shared/types.ts";
import { planReroute } from "./router.ts";
import { normalizeUsageReports } from "./usage-matcher.ts";
import { buildHandoverPrompt, handoverTitle, lastExchange } from "./handover.ts";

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

test("lastExchange reads both wrapped and bare timeline entries, newest first", () => {
  const entries = [
    { item: { type: "user_message", text: "old request" } },
    { item: { type: "assistant_message", text: "old reply" } },
    { type: "user_message", text: "new request" },
    { item: { type: "tool_call", name: "x" } },
    { item: { type: "assistant_message", text: "new reply" } },
  ];
  assert.deepEqual(lastExchange(entries), { user: "new request", assistant: "new reply" });
  assert.deepEqual(lastExchange([]), { user: null, assistant: null });
});

test("handoverTitle replaces prior arrow suffix instead of chaining", () => {
  assert.equal(handoverTitle("Work", "Neon"), "Work → Neon");
  assert.equal(handoverTitle("Work → Neon", "Claude"), "Work → Claude");
  assert.equal(handoverTitle(null, "Neon"), "Handover → Neon");
});

test("handover prompt preserves user opening, tail-clips reply, and fences embedded code blocks safely", () => {
  const userText = "START_MARKER " + "u".repeat(3000) + " END_MARKER";
  const replyText = "HEAD_REPLY " + "```ts\nconst x = 1;\n```\n" + "r".repeat(3000) + " TAIL_REPLY";
  const prompt = buildHandoverPrompt({
    fromAgentId: "abc",
    fromLabel: "antigravity/claude-opus-5-5",
    reason: "weekly quota <= 20%",
    lastUser: userText,
    lastAssistant: replyText,
  });
  assert.ok(prompt.includes("paseo agent logs abc"));
  assert.ok(prompt.includes("START_MARKER"));
  assert.ok(!prompt.includes("END_MARKER"));
  assert.ok(prompt.includes("TAIL_REPLY"));
  assert.ok(!prompt.includes("HEAD_REPLY"));
  assert.ok(prompt.includes("~~~~\n"));
});

test("planReroute never escalates a readOnly (plan) session into a non-plan target", () => {
  const settings: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    quotaThresholdsByPool: { claude: { weekly: 99 } },
  };
  const plan = planReroute({
    profiles: [PROFILES[0], PROFILES[1]], // Antigravity profiles are full-access (no plan mode)
    usage: USAGE,
    settings,
    provider: "claude",
    model: "claude-opus-5-5",
    requireOtherPool: true,
    requireModel: true,
    readOnly: true,
  });
  assert.equal(plan.kind, "no-target");
});
