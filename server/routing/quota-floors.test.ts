import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ROUTER_SETTINGS, type RouterSettings } from "../../shared/policy.ts";
import { matchQuotaWindows } from "../usage/remaining.ts";
import { computePoolWindows, evaluateQuotaThreshold, remainingOf } from "./quota-floors.ts";
import { makeCliUsage, NOW } from "./test-fixtures.ts";

test("5h and weekly floors are independent: a high 5h floor does not touch weekly windows", () => {
  const usage = makeCliUsage({
    agy3p5h: 25,
    agy3pWk: 8,
    agyGem5h: 90,
    agyGemWk: 90,
    claude5h: 100,
    claudeWk: 100,
  });
  // 5h floor 30 trips AGY 3p (25%); weekly floor 5 leaves its 8% weekly alone.
  const settings: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    quotaThresholds: { fiveHour: 30, weekly: 5 },
  };
  const quota = matchQuotaWindows("antigravity", "claude-opus-5-5", usage, NOW);
  assert.deepEqual(quota.remaining, { fiveHour: 25, weekly: 8 });
  const violation = evaluateQuotaThreshold(quota, "antigravity", "claude-opus-5-5", settings);
  assert.deepEqual(violation?.kinds, ["fiveHour"]);
  assert.ok(violation?.reason.startsWith("5h quota <= 30%"));

  // Swap: weekly floor 10 trips (8%), 5h floor 3 does not (25%).
  const swapped = evaluateQuotaThreshold(quota, "antigravity", "claude-opus-5-5", {
    ...DEFAULT_ROUTER_SETTINGS,
    quotaThresholds: { fiveHour: 3, weekly: 10 },
  });
  assert.deepEqual(swapped?.kinds, ["weekly"]);
});

test("pool override inherits the global default for the kind it leaves unset", () => {
  const usage = makeCliUsage({
    agy3p5h: 0,
    agy3pWk: 18,
    agyGem5h: 90,
    agyGemWk: 90,
    claude5h: 100,
    claudeWk: 18,
  });
  const settings: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    quotaThresholds: { fiveHour: 3, weekly: 3 },
    quotaThresholdsByPool: { "antigravity:3p": { weekly: 20 }, claude: { weekly: 20 } },
  };
  const agyQuota = matchQuotaWindows("antigravity", "claude-opus-5-5", usage, NOW);
  const agyViolation = evaluateQuotaThreshold(agyQuota, "antigravity", "claude-opus-5-5", settings);
  assert.deepEqual(agyViolation?.kinds, ["weekly", "fiveHour"]);
  assert.deepEqual(agyViolation?.thresholds, { fiveHour: 3, weekly: 20 });

  const claudeQuota = matchQuotaWindows("claude", "claude-opus-5-5", usage, NOW);
  const claudeViolation = evaluateQuotaThreshold(claudeQuota, "claude", "claude-opus-5-5", settings);
  assert.deepEqual(claudeViolation?.kinds, ["weekly"]);
  assert.ok(claudeViolation?.reason.includes("weekly quota <= 20%"));
});

test("computePoolWindows splits 5h and weekly per pool; 30-day windows count as weekly", () => {
  const usage = makeCliUsage({
    agy3p5h: 40,
    agy3pWk: 12,
    agyGem5h: 100,
    agyGemWk: 81.5,
    claude5h: 70,
    claudeWk: 3,
  });
  const windows = computePoolWindows(
    ["antigravity", "claude", "codex", "opencode"],
    usage,
    DEFAULT_ROUTER_SETTINGS,
    NOW,
  );
  const map = Object.fromEntries(Object.entries(windows).map(([key, pool]) => [key, remainingOf(pool)]));
  assert.equal(windows.claude.weekly?.id, "weekly");
  assert.deepEqual(map["antigravity:3p"], { fiveHour: 40, weekly: 12 });
  assert.deepEqual(map["antigravity:gemini"], { fiveHour: 100, weekly: 81.5 });
  assert.deepEqual(map.claude, { fiveHour: 70, weekly: 3 });
  assert.deepEqual(map.codex, { fiveHour: null, weekly: 95 });
  assert.deepEqual(map.opencode, { fiveHour: null, weekly: null });
  assert.deepEqual(map["opencode-go"], { fiveHour: null, weekly: null });
});

test("opencode-go usage maps exclusively to opencode-go/* models and keeps non-Go opencode models unknown", () => {
  const usage = [
    ...makeCliUsage({
      agy3p5h: 80,
      agy3pWk: 80,
      agyGem5h: 80,
      agyGemWk: 80,
      claude5h: 80,
      claudeWk: 80,
    }),
    {
      providerId: "opencode-go",
      status: "available" as const,
      fetchedAt: "2026-12-31T13:08:43.645Z",
      refresh: null,
      windows: [
        { id: "weekly", label: "Weekly", remainingPct: 64, usedPct: 36, resetsAt: "2027-01-04T00:00:00.000Z" },
        { id: "monthly", label: "Monthly", remainingPct: 22, usedPct: 78, resetsAt: "2027-01-31T11:10:04.000Z" },
      ],
    },
  ];

  // opencode-go/* resolves weekly/monthly (limiting weekly = min(64, 22) = 22).
  const deepseek = matchQuotaWindows("opencode", "opencode-go/deepseek-v4.1-flash-fast", usage, NOW);
  const grok = matchQuotaWindows("opencode", "opencode-go/grok-4.7", usage, NOW);
  assert.equal(deepseek.status, "available");
  assert.deepEqual(deepseek.remaining, { fiveHour: null, weekly: 22 });
  assert.equal(deepseek.minRemainingPct, 22);
  assert.equal(deepseek.limiting.weekly?.id, "monthly");
  assert.deepEqual(grok.remaining, { fiveHour: null, weekly: 22 });

  // Non-Go OpenCode models must never inherit opencode-go quota.
  for (const model of ["google-ai-plan/gemini-4-neon", "anthropic/claude-opus-5-6", "opencode/deepseek-v4.1-flash-free", null]) {
    const nonGo = matchQuotaWindows("opencode", model, usage, NOW);
    assert.equal(nonGo.status, "unknown", String(model));
    assert.equal(nonGo.minRemainingPct, null, String(model));
  }

  // Per-pool floor override for opencode-go applies cleanly.
  const settings: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    quotaThresholdsByPool: { "opencode-go": { weekly: 25 } },
  };
  const violation = evaluateQuotaThreshold(deepseek, "opencode", "opencode-go/deepseek-v4.1-flash-fast", settings);
  assert.deepEqual(violation?.kinds, ["weekly"]);
  assert.ok(violation?.reason.includes("weekly quota <= 25%"));

  // An override on the separate `opencode` pool must NOT leak into `opencode-go/*`: unset `opencode-go` inherits global defaults.
  const opencodeFloorOnly: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    quotaThresholds: { fiveHour: 3, weekly: 3 },
    quotaThresholdsByPool: { opencode: { fiveHour: 40, weekly: 50 } },
  };
  assert.equal(evaluateQuotaThreshold(deepseek, "opencode", "opencode-go/deepseek-v4.1-flash-fast", opencodeFloorOnly), null);

  const windows = computePoolWindows(["antigravity", "claude", "codex", "opencode"], usage, settings, NOW);
  assert.deepEqual(remainingOf(windows["opencode-go"]), { fiveHour: null, weekly: 22 });
  assert.deepEqual(remainingOf(windows.opencode), { fiveHour: null, weekly: null });
});

test("the rolling window of opencode-go is held to the 5h floor, weekly and monthly to the weekly one, with their length or without it", () => {
  const model = "opencode-go/grok-4.7";
  const lengths = { rolling: 18_000, weekly: 604_800, monthly: 2_592_000 };
  const settings: RouterSettings = { ...DEFAULT_ROUTER_SETTINGS, quotaThresholds: { fiveHour: 3, weekly: 3 }, quotaThresholdsByPool: { "opencode-go": { fiveHour: 10, weekly: 25 } } };
  for (const timed of [false, true]) {
    const usage = (left: Record<keyof typeof lengths, number>) => [{
      providerId: "opencode-go", status: "available" as const, fetchedAt: new Date(NOW).toISOString(), refresh: null,
      windows: (["rolling", "weekly", "monthly"] as const).map((id) => ({
        id, label: id, remainingPct: left[id], usedPct: 100 - left[id], resetsAt: null, ...(timed ? { durationSeconds: lengths[id] } : {}),
      })),
    }];
    const broken = (left: Record<keyof typeof lengths, number>) =>
      evaluateQuotaThreshold(matchQuotaWindows("opencode", model, usage(left), NOW), "opencode", model, settings)?.kinds ?? null;
    assert.deepEqual(broken({ rolling: 0, weekly: 60, monthly: 80 }), ["fiveHour"]);
    assert.deepEqual(broken({ rolling: 90, weekly: 60, monthly: 20 }), ["weekly"]);
    // Under the weekly floor but over its own.
    assert.equal(broken({ rolling: 15, weekly: 60, monthly: 80 }), null);

    const pools = computePoolWindows(["opencode"], usage({ rolling: 0, weekly: 60, monthly: 80 }), settings, NOW);
    assert.deepEqual([remainingOf(pools["opencode-go"]), remainingOf(pools.opencode)], [{ fiveHour: 0, weekly: 60 }, { fiveHour: null, weekly: null }]);
  }
});
