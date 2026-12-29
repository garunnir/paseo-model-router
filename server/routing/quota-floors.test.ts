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
});
