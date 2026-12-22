import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
﻿import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_ROUTER_SETTINGS,
  migrateRouterSettingsV1,
  RouterSettingsSchema,
  type RouterProfile,
  type RouterSettings,
} from "../shared/types.ts";
import {
  computePoolRemaining,
  evaluateQuotaThreshold,
  selectModels,
} from "./router.ts";
import { matchQuotaWindows, normalizeUsageReports } from "./usage-matcher.ts";

const PROFILES: RouterProfile[] = [
  {
    id: "agy_claude",
    name: "Claude Opus 5.5 (Antigravity)",
    provider: "antigravity",
    model: "claude-opus-5-5",
    modeId: "full-access",
    thinkingOptionId: "high",
  },
  {
    id: "direct_claude",
    name: "Claude Opus 5.5",
    provider: "claude",
    model: "claude-opus-5-5",
    modeId: "bypassPermissions",
    thinkingOptionId: "high",
  },
  {
    id: "agy_neon",
    name: "Gemini 4 Neon (Antigravity)",
    provider: "antigravity",
    model: "gemini-4-neon",
    modeId: "full-access",
    thinkingOptionId: "high",
  },
  {
    id: "agy_carbon",
    name: "Gemini 4 Carbon",
    provider: "antigravity",
    model: "gemini-4-carbon",
    modeId: "full-access",
    thinkingOptionId: "high",
  },
  {
    id: "codex_luna",
    name: "Codex Luna",
    provider: "codex",
    model: "gpt-6-luna",
    modeId: "full-access",
    thinkingOptionId: "high",
  },
  {
    id: "opencode_neon",
    name: "Gemini 4 Neon (OpenCode)",
    provider: "opencode",
    model: "google-ai-plan/gemini-4-neon",
    modeId: "build",
    thinkingOptionId: "default",
  },
];

function makeCliUsage(opts: {
  agy3p5h: number;
  agy3pWk: number;
  agyGem5h: number;
  agyGemWk: number;
  claude5h: number;
  claudeWk: number;
  codex30d?: number;
}) {
  return normalizeUsageReports([
    {
      sourceId: "claude",
      fetchedAt: "2026-12-11T03:00:00.000Z",
      report: {
        status: "available",
        windows: [
          { id: "five_hour", label: "Session", remainingPct: opts.claude5h, usedPct: 100 - opts.claude5h },
          { id: "weekly", label: "Weekly", remainingPct: opts.claudeWk, usedPct: 100 - opts.claudeWk },
          { id: "weekly_model_fable", label: "Weekly · Fable", remainingPct: 100, usedPct: 0 },
        ],
      },
    },
    {
      sourceId: "antigravity",
      fetchedAt: "2026-12-11T03:00:00.000Z",
      refresh: "manual",
      report: {
        status: "available",
        windows: [
          { id: "3p-5h", label: "Claude and GPT · 5h", remainingPct: opts.agy3p5h },
          { id: "3p-weekly", label: "Claude and GPT · Weekly", remainingPct: opts.agy3pWk },
          { id: "gemini-5h", label: "Gemini · 5h", remainingPct: opts.agyGem5h },
          { id: "gemini-weekly", label: "Gemini · Weekly", remainingPct: opts.agyGemWk },
        ],
      },
    },
    {
      sourceId: "codex",
      fetchedAt: "2026-12-11T03:00:00.000Z",
      report: {
        status: "available",
        windows: [{ id: "2592000s", label: "30-day", remainingPct: opts.codex30d ?? 95 }],
      },
    },
  ]);
}

const NOW = Date.parse("2026-12-11T03:10:00.000Z");

test("picks AGY Claude #1 when 3p windows > 3%", () => {
  const usage = makeCliUsage({
    agy3p5h: 75,
    agy3pWk: 65,
    agyGem5h: 80,
    agyGemWk: 62,
    claude5h: 100,
    claudeWk: 0,
  });
  const res = selectModels({ profiles: PROFILES, usage, nowMs: NOW });
  assert.equal(res.picks.length, 1);
  assert.equal(res.picks[0].profileId, "agy_claude");
  assert.equal(res.picks[0].provider, "antigravity");
  assert.equal(res.picks[0].model, "claude-opus-5-5");
  assert.equal(res.picks[0].minRemainingPct, 65);
});

test("Antigravity 3p exhausted skips AGY Claude even when Gemini windows are 90%, picking Direct Claude #2", () => {
  const usage = makeCliUsage({
    agy3p5h: 2,
    agy3pWk: 50,
    agyGem5h: 90,
    agyGemWk: 90,
    claude5h: 80,
    claudeWk: 40,
  });
  const res = selectModels({ profiles: PROFILES, usage, nowMs: NOW });
  assert.equal(res.picks[0].profileId, "direct_claude");
  assert.equal(res.picks[0].provider, "claude");
  assert.ok(res.skipped.some((s) => s.profileId === "agy_claude" && s.reason.includes("3p-5h=2%")));
});

test("both AGY 3p and Direct Claude exhausted falls through to AGY Gemini 4 Neon #3 (never Codex)", () => {
  const usage = makeCliUsage({
    agy3p5h: 0,
    agy3pWk: 0,
    agyGem5h: 70,
    agyGemWk: 60,
    claude5h: 100,
    claudeWk: 0,
    codex30d: 99,
  });
  const res = selectModels({ profiles: PROFILES, usage, nowMs: NOW });
  assert.equal(res.picks[0].profileId, "agy_neon");
  assert.equal(res.picks[0].provider, "antigravity");
  assert.equal(res.picks[0].model, "gemini-4-neon");
  assert.ok(res.skipped.every((s) => s.profileId !== "agy_neon"));
  assert.ok(!res.picks.some((p) => p.provider === "codex"));
});

test("light role downgrades AGY Claude Opus to claude-sonnet-5-5 when enabled, else picks Carbon", () => {
  const usage = makeCliUsage({
    agy3p5h: 50,
    agy3pWk: 50,
    agyGem5h: 70,
    agyGemWk: 70,
    claude5h: 100,
    claudeWk: 0,
  });
  const res = selectModels({ profiles: PROFILES, usage, role: "light", nowMs: NOW });
  assert.equal(res.picks[0].profileId, "agy_claude");
  assert.equal(res.picks[0].model, "claude-sonnet-5-5");

  const no3p = makeCliUsage({
    agy3p5h: 1,
    agy3pWk: 1,
    agyGem5h: 70,
    agyGemWk: 70,
    claude5h: 100,
    claudeWk: 0,
  });
  const res2 = selectModels({ profiles: PROFILES, usage: no3p, role: "light", nowMs: NOW });
  assert.equal(res2.picks[0].profileId, "agy_carbon");
});

test("advisor role prefers a different model family from the caller", () => {
  const usage = makeCliUsage({
    agy3p5h: 50,
    agy3pWk: 50,
    agyGem5h: 70,
    agyGemWk: 70,
    claude5h: 50,
    claudeWk: 50,
  });
  const forClaude = selectModels({
    profiles: PROFILES,
    usage,
    role: "advisor",
    callerProvider: "claude",
    callerModel: "claude-opus-5-5",
    nowMs: NOW,
  });
  assert.equal(forClaude.picks[0].profileId, "agy_neon");
});

test("diverse role returns distinct model families first up to requested count", () => {
  const usage = makeCliUsage({
    agy3p5h: 50,
    agy3pWk: 50,
    agyGem5h: 70,
    agyGemWk: 70,
    claude5h: 50,
    claudeWk: 50,
  });
  const res = selectModels({ profiles: PROFILES, usage, role: "diverse", count: 3, nowMs: NOW });
  assert.equal(res.picks.length, 3);
  assert.equal(res.picks[0].profileId, "agy_claude");
  assert.equal(res.picks[1].profileId, "agy_neon");
  assert.equal(res.picks[2].profileId, "direct_claude");
});

test("unattended flag maps providers to session-queue safe unattended modes", () => {
  const usage = makeCliUsage({
    agy3p5h: 0,
    agy3pWk: 0,
    agyGem5h: 80,
    agyGemWk: 80,
    claude5h: 80,
    claudeWk: 80,
  });
  const res = selectModels({ profiles: PROFILES, usage, unattended: true, nowMs: NOW });
  assert.equal(res.picks[0].provider, "claude");
  assert.equal(res.picks[0].modeId, "auto");
});

test("all non-blocked candidates <= threshold triggers emergency fallback with warning, never returns blocked Codex", () => {
  const usage = makeCliUsage({
    agy3p5h: 1,
    agy3pWk: 1,
    agyGem5h: 2.5,
    agyGemWk: 2.5,
    claude5h: 0,
    claudeWk: 0,
    codex30d: 100,
  });
  const res = selectModels({ profiles: PROFILES, usage, nowMs: NOW });
  assert.equal(res.picks.length, 1);
  assert.equal(res.picks[0].profileId, "agy_neon");
  assert.equal(res.picks[0].emergencyFallback, true);
  assert.ok(res.warnings.some((w) => w.includes("highest-remaining")));
});

test("emergency fallback still respects requested role over an earlier non-matching profile", () => {
  const usage = makeCliUsage({
    agy3p5h: 0,
    agy3pWk: 0,
    agyGem5h: 0,
    agyGemWk: 0,
    claude5h: 0,
    claudeWk: 32,
  });
  const claudeOnly: RouterProfile[] = [
    {
      id: "direct_sonnet",
      name: "Sonnet 5.5",
      provider: "claude",
      model: "claude-sonnet-5-5",
      modeId: "auto",
      thinkingOptionId: "medium",
    },
    PROFILES.find((p) => p.id === "direct_claude")!,
  ];
  const settings: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    entries: [
      { profileId: "direct_sonnet", enabled: true, roles: ["light"] },
      { profileId: "direct_claude", enabled: true, roles: ["primary", "advisor"] },
    ],
  };
  const res = selectModels({ profiles: claudeOnly, usage, settings, role: "primary", nowMs: NOW });
  assert.equal(res.picks.length, 1);
  assert.equal(res.picks[0].profileId, "direct_claude");
  assert.equal(res.picks[0].emergencyFallback, true);
});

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

test("custom settings entry order overrides config.json order", () => {
  const usage = makeCliUsage({
    agy3p5h: 80,
    agy3pWk: 80,
    agyGem5h: 80,
    agyGemWk: 80,
    claude5h: 80,
    claudeWk: 80,
  });
  const custom: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    entries: [
      { profileId: "agy_neon", enabled: true, roles: ["primary"] },
      { profileId: "agy_claude", enabled: true, roles: ["primary"] },
    ],
  };
  const res = selectModels({ profiles: PROFILES, usage, settings: custom, nowMs: NOW });
  assert.equal(res.picks[0].profileId, "agy_neon");
});

test("advisor role cross-family sorting works for Antigravity callers when callerModel is provided", () => {
  const usage = makeCliUsage({
    agy3p5h: 50,
    agy3pWk: 50,
    agyGem5h: 70,
    agyGemWk: 70,
    claude5h: 50,
    claudeWk: 50,
  });
  const settings: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    entries: [
      { profileId: "agy_claude", enabled: true, roles: ["primary", "advisor"] },
      { profileId: "agy_neon", enabled: true, roles: ["primary", "advisor"] },
      { profileId: "direct_claude", enabled: true, roles: ["primary", "advisor"] },
      { profileId: "agy_carbon", enabled: true, roles: ["advisor", "light"] },
    ],
  };

  const forAgyNeon = selectModels({
    profiles: PROFILES,
    usage,
    settings,
    role: "advisor",
    callerProvider: "antigravity",
    callerModel: "gemini-4-neon",
    nowMs: NOW,
  });
  // Prefers different family (claude) AND different provider (direct_claude) over same-provider AGY Claude.
  assert.equal(forAgyNeon.picks[0].profileId, "direct_claude");

  const forAgyClaude = selectModels({
    profiles: PROFILES,
    usage,
    settings,
    role: "advisor",
    callerProvider: "antigravity",
    callerModel: "claude-opus-5-5",
    nowMs: NOW,
  });
  assert.equal(forAgyClaude.picks[0].profileId, "agy_neon");

  // When cross-family quotas are exhausted, prefer a distinct model over the caller's exact model.
  const onlyGemini = makeCliUsage({
    agy3p5h: 0,
    agy3pWk: 0,
    agyGem5h: 70,
    agyGemWk: 70,
    claude5h: 0,
    claudeWk: 0,
  });
  const forAgyNeonFallback = selectModels({
    profiles: PROFILES,
    usage: onlyGemini,
    settings,
    role: "advisor",
    callerProvider: "antigravity",
    callerModel: "gemini-4-neon",
    nowMs: NOW,
  });
  assert.equal(forAgyNeonFallback.picks[0].profileId, "agy_carbon");
});

test("readOnly forces modeId='plan' on Claude and warns on non-Claude providers", () => {
  const usage = makeCliUsage({
    agy3p5h: 0,
    agy3pWk: 0,
    agyGem5h: 70,
    agyGemWk: 70,
    claude5h: 50,
    claudeWk: 50,
  });
  const claudePick = selectModels({
    profiles: PROFILES,
    usage,
    role: "primary",
    readOnly: true,
    nowMs: NOW,
  });
  assert.equal(claudePick.picks[0].provider, "claude");
  assert.equal(claudePick.picks[0].modeId, "plan");
  assert.ok(!claudePick.warnings.some((w) => w.includes("Read-only requested")));

  const agyPick = selectModels({
    profiles: PROFILES,
    usage,
    role: "advisor",
    callerProvider: "claude",
    callerModel: "claude-opus-5-5",
    readOnly: true,
    nowMs: NOW,
  });
  assert.equal(agyPick.picks[0].provider, "antigravity");
  assert.ok(agyPick.warnings.some((w) => w.includes("STRICTLY READ-ONLY")));
});


test("per-pool weekly floor skips antigravity:3p without affecting antigravity:gemini", () => {
  const usage = makeCliUsage({
    agy3p5h: 100,
    agy3pWk: 18,
    agyGem5h: 100,
    agyGemWk: 18,
    claude5h: 100,
    claudeWk: 15,
  });
  const settings: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    quotaThresholdsByPool: {
      "antigravity:3p": { weekly: 20 },
      claude: { weekly: 20 },
      "antigravity:gemini": { weekly: 10 },
    },
  };
  const res = selectModels({ profiles: PROFILES, usage, settings, nowMs: NOW });
  assert.equal(res.picks[0].profileId, "agy_neon");
  assert.equal(res.picks[0].emergencyFallback, false);
  assert.ok(res.skipped.some((s) => s.profileId === "agy_claude" && s.reason.includes("weekly quota <= 20%")));
  assert.ok(res.skipped.some((s) => s.profileId === "direct_claude" && s.reason.includes("weekly quota <= 20%")));
});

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

test("floors are soft: falls back to highest-remaining candidate when every pool is below its floor", () => {
  const usage = makeCliUsage({
    agy3p5h: 100,
    agy3pWk: 15,
    agyGem5h: 100,
    agyGemWk: 25,
    claude5h: 100,
    claudeWk: 10,
    codex30d: 100,
  });
  const settings: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    quotaThresholdsByPool: {
      "antigravity:3p": { weekly: 20 },
      "antigravity:gemini": { weekly: 30 },
      claude: { weekly: 20 },
    },
  };
  const res = selectModels({ profiles: PROFILES, usage, settings, nowMs: NOW });
  assert.equal(res.picks.length, 1);
  assert.equal(res.picks[0].profileId, "agy_neon");
  assert.equal(res.picks[0].emergencyFallback, true);
  assert.ok(res.warnings.some((w) => w.includes("5h/weekly quota floors")));
});

test("computePoolRemaining splits 5h and weekly per pool; 30-day windows count as weekly", () => {
  const usage = makeCliUsage({
    agy3p5h: 40,
    agy3pWk: 12,
    agyGem5h: 100,
    agyGemWk: 81.5,
    claude5h: 70,
    claudeWk: 3,
  });
  const map = computePoolRemaining(
    ["antigravity", "claude", "codex", "opencode"],
    usage,
    DEFAULT_ROUTER_SETTINGS,
    NOW,
  );
  assert.deepEqual(map["antigravity:3p"], { fiveHour: 40, weekly: 12 });
  assert.deepEqual(map["antigravity:gemini"], { fiveHour: 100, weekly: 81.5 });
  assert.deepEqual(map.claude, { fiveHour: 70, weekly: 3 });
  assert.deepEqual(map.codex, { fiveHour: null, weekly: 95 });
  assert.deepEqual(map.opencode, { fiveHour: null, weekly: null });
});

test("v1 settings migrate: global floor -> both kinds, pool weekly -> max(global, pool)", () => {
  const migrated = RouterSettingsSchema.parse(
    migrateRouterSettingsV1({
      entries: [],
      minRemainingPct: 5,
      weeklyMinRemainingPctByPool: { codex: 20, claude: 2 },
      blockedProviders: ["codex"],
    }),
  );
  assert.deepEqual(migrated.quotaThresholds, { fiveHour: 5, weekly: 5 });
  assert.deepEqual(migrated.quotaThresholdsByPool, { codex: { weekly: 20 }, claude: { weekly: 5 } });
  assert.equal("minRemainingPct" in migrated, false);
  assert.deepEqual(migrated.blockedProviders, ["codex"]);
});

const ORCHESTRATOR_USAGE = makeCliUsage({ agy3p5h: 80, agy3pWk: 80, agyGem5h: 80, agyGemWk: 80, claude5h: 80, claudeWk: 80 });
const withRoles = (roles: Record<string, RouterSettings["entries"][number]["roles"]>): RouterSettings => ({
  ...DEFAULT_ROUTER_SETTINGS,
  blockedProviders: [],
  entries: Object.entries(roles).map(([profileId, list]) => ({ profileId, enabled: true, roles: list })),
});

test("an orchestrator-only profile is handed out for no other role, not even as a fallback", () => {
  const settings = withRoles({ direct_claude: ["orchestrator"], agy_carbon: ["advisor"] });
  for (const role of ["primary", "light", "advisor", "diverse"] as const) {
    const res = selectModels({ profiles: PROFILES, usage: ORCHESTRATOR_USAGE, settings, role, count: 5, nowMs: NOW });
    assert.ok(res.picks.length > 0, role);
    assert.ok(res.picks.every((p) => p.profileId !== "direct_claude"), role);
    assert.match(res.skipped.find((s) => s.profileId === "direct_claude")?.reason ?? "", /orchestrator only/);
  }
  // Alone and with quota left, it is still not the answer; at the floor it is not the emergency fallback either.
  const alone = PROFILES.filter((p) => p.id === "direct_claude");
  assert.deepEqual(selectModels({ profiles: alone, usage: ORCHESTRATOR_USAGE, settings, nowMs: NOW }).picks, []);
  const atFloor = makeCliUsage({ agy3p5h: 80, agy3pWk: 80, agyGem5h: 80, agyGemWk: 80, claude5h: 0, claudeWk: 0 });
  assert.deepEqual(selectModels({ profiles: alone, usage: atFloor, settings, nowMs: NOW }).picks, []);
});

test("an orchestrator that also has a work role is handed out in that role", () => {
  const settings = withRoles({ direct_claude: ["orchestrator", "primary"] });
  const res = selectModels({ profiles: PROFILES, usage: ORCHESTRATOR_USAGE, settings, role: "primary", nowMs: NOW });
  assert.equal(res.picks[0].profileId, "direct_claude");
  assert.equal(res.picks[0].outsideRole, false);
});

test("the orchestrator seat: tagged profiles first, then primary ones, then the rest", () => {
  const settings = withRoles({
    agy_carbon: ["light"],
    agy_claude: ["primary"],
    direct_claude: ["orchestrator"],
    agy_neon: ["advisor"],
  });
  // Only the four tagged above: the other fixtures would default to primary.
  const profiles = PROFILES.filter((p) => settings.entries.some((entry) => entry.profileId === p.id));
  const pick = (usage: ReturnType<typeof makeCliUsage>) =>
    selectModels({ profiles, usage, settings, role: "orchestrator", count: 5, nowMs: NOW }).picks;
  assert.deepEqual(pick(ORCHESTRATOR_USAGE).map((p) => p.profileId), ["direct_claude", "agy_claude", "agy_carbon", "agy_neon"]);
  assert.deepEqual(pick(ORCHESTRATOR_USAGE).slice(0, 2).map((p) => p.outsideRole), [false, true]);
  // No orchestrator has quota left: the seat goes where a primary request would.
  const claudeOut = makeCliUsage({ agy3p5h: 80, agy3pWk: 80, agyGem5h: 80, agyGemWk: 80, claude5h: 0, claudeWk: 0 });
  assert.equal(pick(claudeOut)[0].profileId, "agy_claude");
});

test("CLI refuses broken policy envelopes and inaccessible paths before querying usage", (t) => {
  const home = fs.mkdtempSync(path.resolve(".policy-test-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, "plugin-settings", "model-router");
  fs.mkdirSync(dir, { recursive: true });
  const check = () => {
    const result = spawnSync(process.execPath, ["--experimental-strip-types", "server/cli.ts", "--home", home], {
      encoding: "utf8", env: { ...process.env, PASEO_BIN: path.join(home, "unused") },
    });
    assert.equal(result.status, 1, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.deepEqual(output.picks, []);
    assert.match(output.warnings[0], /policy .* could not be read/);
  };
  for (const body of ['{"version":2,"values":null}', '{"version":2}', '[]', '{']) {
    fs.writeFileSync(path.join(dir, "policy.json"), body);
    check();
  }
  const policy = path.join(dir, "policy.json");
  fs.unlinkSync(policy);
  fs.mkdirSync(policy);
  check();
});
