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
