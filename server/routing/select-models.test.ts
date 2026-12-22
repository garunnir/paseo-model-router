import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ROUTER_SETTINGS, type RouterSettings } from "../../shared/policy.ts";
import type { RouterProfile } from "../../shared/route.ts";
import { selectModels } from "./select-models.ts";
import { makeCliUsage, NOW, PROFILES } from "./test-fixtures.ts";

test("picks AGY Claude #1 when 3p windows > 3%", () => {
  const usage = makeCliUsage({
    agy3p5h: 75,
    agy3pWk: 65,
    agyGem5h: 80,
    agyGemWk: 62,
    claude5h: 100,
    claudeWk: 0,
  });
  const res = selectModels({ settings: DEFAULT_ROUTER_SETTINGS, profiles: PROFILES, usage, nowMs: NOW });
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
  const res = selectModels({ settings: DEFAULT_ROUTER_SETTINGS, profiles: PROFILES, usage, nowMs: NOW });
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
  const res = selectModels({ settings: DEFAULT_ROUTER_SETTINGS, profiles: PROFILES, usage, nowMs: NOW });
  assert.equal(res.picks[0].profileId, "agy_neon");
  assert.equal(res.picks[0].provider, "antigravity");
  assert.equal(res.picks[0].model, "gemini-4-neon");
  assert.ok(res.skipped.every((s) => s.profileId !== "agy_neon"));
  assert.ok(!res.picks.some((p) => p.provider === "codex"));
});

test("a light request goes to a light profile and keeps the profile's own model", () => {
  const usage = makeCliUsage({ agy3p5h: 50, agy3pWk: 50, agyGem5h: 70, agyGemWk: 70, claude5h: 100, claudeWk: 0 });
  const settings: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    entries: [{ profileId: "agy_claude", enabled: true, roles: ["primary"] }],
  };
  const res = selectModels({ profiles: PROFILES, usage, settings, role: "light", nowMs: NOW });
  assert.equal(res.picks[0].profileId, "agy_carbon");
  const tagged = selectModels({ settings: DEFAULT_ROUTER_SETTINGS, profiles: PROFILES, usage, role: "light", nowMs: NOW });
  assert.deepEqual([tagged.picks[0].profileId, tagged.picks[0].model], ["agy_claude", "claude-opus-5-5"]);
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
    settings: DEFAULT_ROUTER_SETTINGS,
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
  const res = selectModels({ settings: DEFAULT_ROUTER_SETTINGS, profiles: PROFILES, usage, role: "diverse", count: 3, nowMs: NOW });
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
  const res = selectModels({ settings: DEFAULT_ROUTER_SETTINGS, profiles: PROFILES, usage, unattended: true, nowMs: NOW });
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
  const res = selectModels({ settings: DEFAULT_ROUTER_SETTINGS, profiles: PROFILES, usage, nowMs: NOW });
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
    settings: DEFAULT_ROUTER_SETTINGS,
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
    settings: DEFAULT_ROUTER_SETTINGS,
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
