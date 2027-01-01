import assert from "node:assert/strict";
import test from "node:test";
import { NOW } from "../routing/test-fixtures.ts";
import { normalizeUsageReports } from "./normalize.ts";
import { matchQuotaWindows } from "./remaining.ts";

test("SDK listUsage shape normalizes identically to CLI usage shape", () => {
  const sdkUsage = normalizeUsageReports({
    providers: [
      {
        providerId: "antigravity",
        status: "available",
        fetchedAt: "2026-12-11T03:00:00.000Z",
        windows: [
          { id: "3p-5h", label: "3p 5h", usedPct: 30 },
          { id: "gemini-5h", label: "Gem 5h", usedPct: 80 },
        ],
      },
    ],
  });
  const claudeEval = matchQuotaWindows("antigravity", "claude-opus-5-5", sdkUsage, NOW);
  const gemEval = matchQuotaWindows("antigravity", "gemini-4-neon", sdkUsage, NOW);
  assert.equal(claudeEval.minRemainingPct, 70);
  assert.equal(gemEval.minRemainingPct, 20);
});

test("a window whose reset has passed since the reading is full, and the others stay as read", () => {
  const at = Date.parse("2026-12-31T13:00:00Z");
  for (const refresh of ["automatic", "manual"]) {
    const usage = normalizeUsageReports([{ sourceId: "claude", refresh, fetchedAt: "2026-12-31T12:50:00Z", report: { status: "available", windows: [
      { id: "five_hour", label: "Session", remainingPct: 0, resetsAt: "2026-12-31T13:00:00Z", durationSeconds: 18_000 },
      { id: "weekly", label: "Weekly", remainingPct: 60, resetsAt: "2027-01-03T05:00:00Z", durationSeconds: 604_800 },
    ] } }]);
    const seen = (nowMs: number) => {
      const { remaining, limiting } = matchQuotaWindows("claude", "claude-opus-5-6", usage, nowMs);
      return [remaining.fiveHour, limiting.fiveHour?.resetsAt, remaining.weekly];
    };
    assert.deepEqual(seen(at - 1), [0, "2026-12-31T13:00:00Z", 60]);
    assert.deepEqual(seen(at), [100, null, 60]);
  }
});

test("any model family that Claude limits apart is limited by its own weekly window alone", () => {
  const usage = normalizeUsageReports({ providers: [{ providerId: "claude", status: "available", windows: [
    { id: "weekly", label: "Weekly", remainingPct: 80 },
    { id: "weekly_model_fable", label: "Weekly · Fable", remainingPct: 30 },
    { id: "weekly_model_haiku", label: "Weekly · Haiku", remainingPct: 20 },
    { id: "weekly_model_new_kind", label: "Weekly · New Kind", remainingPct: 10 },
  ] }] });
  const left = (model: string | null) => matchQuotaWindows("claude", model, usage, NOW).remaining.weekly;
  assert.deepEqual(["claude-fable-5-2", "claude-haiku-5-5", "claude-new-kind-1", "claude-opus-5-6", null].map(left), [30, 20, 10, 80, 80]);
  // Also when Claude names no window for all models: then nothing is known of the others.
  const haikuAlone = normalizeUsageReports({ providers: [{ providerId: "claude", status: "available", windows: [{ id: "weekly_model_haiku", label: "Weekly · Haiku", remainingPct: 0 }] }] });
  const of = (model: string | null) => { const { status, remaining } = matchQuotaWindows("claude", model, haikuAlone, NOW); return [status, remaining.weekly]; };
  assert.deepEqual(["claude-haiku-5-5", "claude-opus-5-6", null].map(of), [["available", 0], ["unknown", null], ["unknown", null]]);
});
