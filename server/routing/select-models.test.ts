import assert from "node:assert/strict";
import test from "node:test";
import { CATEGORIES, DEFAULT_ROUTER_SETTINGS, ruleLists, type RouterSettings } from "../../shared/policy.ts";
import type { RouterProfile } from "../../shared/route.ts";
import { planReroute } from "./reroute.ts";
import { selectModels } from "./select-models.ts";
import { listsOf, makeCliUsage, NOW, PROFILES, type RolesByCategory } from "./test-fixtures.ts";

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
    entries: ruleLists({ dev: [{ profileId: "agy_claude", enabled: true, roles: ["primary"] }] }),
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
    entries: ruleLists({ dev: [
      { profileId: "direct_sonnet", enabled: true, roles: ["light"] },
      { profileId: "direct_claude", enabled: true, roles: ["primary", "advisor"] },
    ] }),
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
    entries: ruleLists({ dev: [
      { profileId: "agy_neon", enabled: true, roles: ["primary"] },
      { profileId: "agy_claude", enabled: true, roles: ["primary"] },
    ] }),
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
    entries: ruleLists({ dev: [
      { profileId: "agy_claude", enabled: true, roles: ["primary", "advisor"] },
      { profileId: "agy_neon", enabled: true, roles: ["primary", "advisor"] },
      { profileId: "direct_claude", enabled: true, roles: ["primary", "advisor"] },
      { profileId: "agy_carbon", enabled: true, roles: ["advisor", "light"] },
    ] }),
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

const FULL = makeCliUsage({ agy3p5h: 80, agy3pWk: 80, agyGem5h: 80, agyGemWk: 80, claude5h: 80, claudeWk: 80 });
const CLAUDE_OUT = makeCliUsage({ agy3p5h: 80, agy3pWk: 80, agyGem5h: 80, agyGemWk: 80, claude5h: 0, claudeWk: 0 });
/** Only the profiles named here take part: the others would default to development. */
const withRoles = (roles: Record<string, RolesByCategory>) => ({
  profiles: PROFILES.filter((p) => p.id in roles),
  nowMs: NOW,
  settings: {
    ...DEFAULT_ROUTER_SETTINGS,
    blockedProviders: [],
    entries: listsOf(roles),
  } satisfies RouterSettings,
});
const ids = (res: ReturnType<typeof selectModels>) => res.picks.map((p) => p.profileId);

test("work stays in its category: an orche-only profile gets none, not even as a fallback", () => {
  const world = withRoles({ direct_claude: { orche: ["primary", "light", "advisor"] }, agy_carbon: { dev: ["advisor"] }, agy_neon: { art: ["light"] } });
  for (const role of ["primary", "light", "advisor", "diverse"] as const) {
    assert.deepEqual(ids(selectModels({ ...world, usage: FULL, role, count: 5 })), ["agy_carbon"], role);
    assert.deepEqual(ids(selectModels({ ...world, usage: FULL, category: "art", role, count: 5 })), ["agy_neon"], role);
  }
  // At the floor it is not the emergency fallback either.
  const alone = withRoles({ direct_claude: { orche: ["primary"] } });
  for (const category of CATEGORIES.filter((c) => c !== "orche")) {
    assert.deepEqual(ids(selectModels({ ...alone, usage: CLAUDE_OUT, category })), [], category);
  }
});

test("a read-only request gets the provider's read-only mode, or the profile's own and a warning", () => {
  const cases = [
    ["direct_claude", false, "plan"],
    ["direct_claude", true, "plan"],
    ["agy_carbon", false, "plan"],
    // Its plan mode asks the session's creator before a write, and an unattended one is always told no.
    ["agy_carbon", true, "own"],
    ["codex_luna", false, "own"],
  ] as const;
  for (const [id, unattended, mode] of cases) {
    const world = withRoles({ [id]: { dev: ["advisor"] } });
    const profiles = world.profiles.map((p) => ({ ...p, modeId: "own" }));
    const res = selectModels({ ...world, profiles, usage: FULL, role: "advisor", readOnly: true, unattended });
    assert.deepEqual([ids(res), res.picks[0].modeId], [[id], mode], `${id} ${unattended}`);
    assert.equal(res.warnings.some((w) => w.includes("STRICTLY READ-ONLY")), mode !== "plan", `${id} ${unattended}`);
  }
});

test("a reader is read-only without being asked to be, also when nobody has the role", () => {
  const roles = { direct_claude: { dev: ["primary"] }, agy_carbon: { dev: ["reader"] }, codex_luna: { dev: ["light"] } } satisfies Record<string, RolesByCategory>;
  const ask = { usage: FULL, role: "reader" } as const;
  const told = (res: ReturnType<typeof selectModels>) => [res.picks.map((p) => [p.profileId, p.modeId, p.outsideRole]), res.readOnly, res.warnings.length];
  assert.deepEqual(told(selectModels({ ...withRoles(roles), ...ask })), [[["agy_carbon", "plan", false]], true, 0]);
  const { agy_carbon: _reader, ...others } = roles;
  assert.deepEqual(told(selectModels({ ...withRoles(others), ...ask })), [[["direct_claude", "plan", true]], true, 0]);
  const codex = selectModels({ ...withRoles({ codex_luna: { dev: ["reader"] } }), ...ask });
  assert.match(codex.warnings.join(), /codex got no read-only modeId; enforce STRICTLY READ-ONLY/);
});

test("within a category the role comes first, then the category's other roles", () => {
  const world = withRoles({ agy_carbon: { writing: ["light"] }, agy_claude: { dev: ["primary"] }, direct_claude: { writing: ["primary"], dev: ["light"] } });
  const res = selectModels({ ...world, usage: FULL, category: "writing", count: 5 });
  assert.deepEqual(res.picks.map((p) => [p.profileId, p.outsideRole]), [["direct_claude", false], ["agy_carbon", true]]);
  assert.match(res.picks[1].reason, /outside writing\/primary/);
});

const LUNA = { provider: "codex", model: "gpt-6-luna" };
const BY_CLAUDE = { callerProvider: "claude", callerModel: "claude-opus-5-5" };
const BY_LUNA = { callerProvider: "codex", callerModel: "gpt-6-luna" };
const NOT_INDEPENDENT = /Not an independent review/;

test("a review goes to another family than the author's, whoever asks", () => {
  const world = withRoles({ codex_luna: { art: ["advisor"] }, direct_claude: { art: ["advisor"] } });
  for (const caller of [BY_CLAUDE, BY_LUNA, {}]) {
    const res = selectModels({ ...world, ...caller, usage: FULL, category: "art", role: "advisor", author: LUNA });
    assert.deepEqual(res.picks.map((p) => [p.profileId, p.outsideRole]), [["direct_claude", false]]);
    assert.deepEqual(res.warnings, []);
  }
});

test("a review goes to another family even without the advisor role; a plain advisor pick keeps to the role", () => {
  const world = withRoles({ codex_luna: { art: ["advisor"] }, direct_claude: { art: ["primary"] } });
  const ask = { ...world, usage: FULL, category: "art", role: "advisor" } as const;
  const review = selectModels({ ...ask, ...BY_CLAUDE, author: LUNA });
  assert.deepEqual(review.picks.map((p) => [p.profileId, p.outsideRole]), [["direct_claude", true]]);
  assert.deepEqual(review.warnings, []);
  for (const caller of [BY_CLAUDE, BY_LUNA]) {
    const plain = selectModels({ ...ask, ...caller });
    assert.deepEqual(plain.picks.map((p) => [p.profileId, p.outsideRole]), [["codex_luna", false]]);
    assert.deepEqual(plain.warnings, []);
  }
});

test("a review by the author's own family says that it is not independent, and why", () => {
  const ask = { usage: FULL, category: "art", role: "advisor", author: LUNA } as const;
  const alone = selectModels({ ...withRoles({ codex_luna: { art: ["advisor"] }, direct_claude: { dev: ["advisor"] } }), ...ask });
  assert.deepEqual(ids(alone), ["codex_luna"]);
  assert.equal(alone.warnings.length, 1);
  assert.match(alone.warnings[0], /Not an independent review: Codex Luna is of .*, because no profile of another model family is available in 'art' for this call\. Tell/);
  // Switched on, but at its floor: it may not work either.
  const both = withRoles({ codex_luna: { art: ["advisor"] }, direct_claude: { art: ["advisor"] } });
  const atFloor = selectModels({ ...both, ...ask, usage: CLAUDE_OUT });
  assert.deepEqual(ids(atFloor), ["codex_luna"]);
  assert.match(atFloor.warnings.join(), NOT_INDEPENDENT);
});

test("the order for a review: family, role, provider, model, then the user's order", () => {
  const world = withRoles({
    agy_neon: { dev: ["advisor"] }, agy_carbon: { dev: ["advisor"] }, codex_luna: { dev: ["primary"] }, agy_claude: { dev: ["advisor"] }, direct_claude: { dev: ["advisor"] },
  });
  const res = selectModels({ ...world, usage: FULL, role: "advisor", count: 5, author: { provider: "antigravity", model: "gemini-4-neon" } });
  assert.deepEqual(ids(res), ["direct_claude", "agy_claude", "codex_luna", "agy_carbon", "agy_neon"]);
  // Other families were picked too: the two of the author's family are named, and no reason is given that would be false.
  const [carbon, neon] = res.picks.slice(3).map((pick) => pick.name);
  assert.deepEqual(res.warnings.filter((line) => NOT_INDEPENDENT.test(line)), [
    `Not an independent review: ${carbon}, ${neon} are of the model family that made the work. Tell the user.`,
  ]);
});

test("a review stays in the category asked for before it goes on in development for another family", () => {
  const world = withRoles({ direct_claude: { dev: ["advisor"] }, codex_luna: { orche: ["primary"] } });
  const res = selectModels({ ...world, usage: FULL, category: "orche", role: "advisor", count: 2, author: LUNA });
  assert.deepEqual(ids(res), ["codex_luna", "direct_claude"]);
  assert.match(res.warnings.join(), NOT_INDEPENDENT);
});

test("nobody picked: the warning gives the reasons of that category's profiles only", () => {
  const world = withRoles({ direct_claude: { art: ["primary"] }, agy_neon: { dev: ["primary"] } });
  const [warning] = selectModels({ ...world, usage: FULL, category: "art", excludeProviders: ["claude", "antigravity"] }).warnings;
  assert.match(warning, /art work\. Claude Opus 5\.5: excluded/);
  assert.doesNotMatch(warning, /Neon/);
});

test("the user's chat: orche first, then development, never a profile of another category", () => {
  const world = withRoles({
    agy_carbon: { dev: ["light"] }, agy_claude: { dev: ["primary"] }, direct_claude: { orche: ["primary"] }, agy_neon: { art: ["primary"] },
  });
  assert.deepEqual(ids(selectModels({ ...world, usage: FULL, category: "orche", count: 5 })), ["direct_claude", "agy_claude", "agy_carbon"]);
  // Nobody of orche has quota left: it goes where development work would.
  assert.equal(ids(selectModels({ ...world, usage: CLAUDE_OUT, category: "orche" }))[0], "agy_claude");
});

test("emergency fallback stays in the category while it can, even with less left", () => {
  const world = withRoles({ agy_neon: { dev: ["primary"] }, direct_claude: { orche: ["light"] } });
  const usage = makeCliUsage({ agy3p5h: 0, agy3pWk: 0, agyGem5h: 3, agyGemWk: 3, claude5h: 2, claudeWk: 2 });
  assert.deepEqual(ids(selectModels({ ...world, usage, category: "orche" })), ["direct_claude"]);
});

test("each category has its own order and its own switches", () => {
  const world = withRoles({ direct_claude: { dev: ["primary"], art: ["primary"] }, agy_neon: { dev: ["primary"], art: ["primary"] } });
  const { entries } = world.settings;
  const ask = (art: typeof entries.art, category: "dev" | "art") =>
    ids(selectModels({ ...world, settings: { ...world.settings, entries: { ...entries, art } }, usage: FULL, category, count: 5 }));
  const turned = [...entries.art].reverse();
  assert.deepEqual(ask(turned, "art"), ["agy_neon", "direct_claude"]);
  assert.deepEqual(ask(turned, "dev"), ["direct_claude", "agy_neon"]);
  const neonOff = entries.art.map((rule) => ({ ...rule, enabled: rule.profileId !== "agy_neon" }));
  assert.deepEqual(ask(neonOff, "art"), ["direct_claude"]);
  assert.deepEqual(ask(neonOff, "dev"), ["direct_claude", "agy_neon"]);
});

test("the chat going on in development follows the development order", () => {
  const world = withRoles({ direct_claude: { dev: ["primary"] }, agy_neon: { dev: ["primary"] } });
  const entries = { ...world.settings.entries, orche: [...world.settings.entries.orche].reverse() };
  assert.deepEqual(ids(selectModels({ ...world, settings: { ...world.settings, entries }, usage: FULL, category: "orche", count: 5 })), ["direct_claude", "agy_neon"]);
});

test("diverse uses up the category asked for before it goes on in development", () => {
  const world = withRoles({ agy_claude: { orche: ["primary"] }, direct_claude: { orche: ["primary"] }, agy_neon: { dev: ["primary"] }, agy_carbon: { orche: ["light"] } });
  const ask = (count: number) => ids(selectModels({ ...world, usage: FULL, category: "orche", role: "diverse", count }));
  // One of each family of orche, then its second Claude, and only then development.
  assert.deepEqual(ask(2), ["agy_claude", "agy_carbon"]);
  assert.deepEqual(ask(4), ["agy_claude", "agy_carbon", "direct_claude", "agy_neon"]);
});

test("a mobilized pool goes before the priority order, and before nothing else", () => {
  const usage = makeCliUsage({ agy3p5h: 90, agy3pWk: 90, agyGem5h: 90, agyGemWk: 90, claude5h: 90, claudeWk: 90 });
  const entries = listsOf({
    direct_claude: { dev: ["primary", "advisor"] },
    agy_claude: { dev: ["primary", "advisor"] },
    agy_neon: { dev: ["primary", "advisor"] },
    agy_carbon: { dev: ["advisor"], art: ["primary"] },
    codex_luna: { dev: ["primary"] },
    opencode_neon: { dev: ["primary"] },
  });
  const settings = { ...DEFAULT_ROUTER_SETTINGS, unknownUsagePolicy: "allow" as const, entries };
  const ask = (change: Partial<Parameters<typeof selectModels>[0]>) =>
    selectModels({ profiles: PROFILES, usage, settings, count: 5, nowMs: NOW, ...change }).picks.map((pick) => pick.profileId);
  assert.deepEqual(ask({}), ["direct_claude", "agy_claude", "agy_neon", "opencode_neon", "agy_carbon"]);
  // The one without the role asked for stays behind those that have it.
  assert.deepEqual(ask({ urgentPool: "antigravity:gemini" }), ["agy_neon", "direct_claude", "agy_claude", "opencode_neon", "agy_carbon"]);
  assert.equal(ask({ urgentPool: "antigravity:3p" })[0], "agy_claude");
  // Blocked, of unknown usage, off in the category, at the floor: put first by nothing.
  for (const urgentPool of ["codex", "opencode"]) assert.deepEqual(ask({ urgentPool }), ask({}));
  assert.deepEqual(ask({ urgentPool: "claude", category: "art" }), ["agy_carbon"]);
  const spent = makeCliUsage({ agy3p5h: 90, agy3pWk: 90, agyGem5h: 90, agyGemWk: 2, claude5h: 90, claudeWk: 90 });
  assert.deepEqual(ask({ urgentPool: "antigravity:gemini", usage: spent }), ask({ usage: spent }));
  // A review still goes to another family than the author's.
  assert.equal(ask({ role: "advisor", author: { provider: "claude", model: "claude-opus-5-5" }, urgentPool: "claude" })[0], "agy_neon");
  const chat = { profiles: PROFILES, usage, provider: "codex", model: "gpt-6-luna", floor: false, requireOtherPool: false, nowMs: NOW };
  const plan = planReroute({ ...chat, settings, urgentPool: "antigravity:gemini" });
  assert.equal(plan.kind === "move" && plan.target.profileId, "agy_neon");
});

test("opencode-go models resolve opencode-go quota under skip policy while non-Go opencode models stay skipped", () => {
  const goProfiles: RouterProfile[] = [
    { id: "oc_google", name: "Gemini (OpenCode)", provider: "opencode", model: "google-ai-plan/gemini-4-neon", modeId: "build", thinkingOptionId: "default" },
    { id: "oc_anthropic", name: "Opus (OpenCode)", provider: "opencode", model: "anthropic/claude-opus-5-6", modeId: "build", thinkingOptionId: "default" },
    { id: "oc_free", name: "DeepSeek Free", provider: "opencode", model: "opencode/deepseek-v4.1-flash-free", modeId: "build", thinkingOptionId: "default" },
    { id: "oc_deepseek", name: "DeepSeek Go", provider: "opencode", model: "opencode-go/deepseek-v4.1-flash-fast", modeId: "build", thinkingOptionId: "max" },
    { id: "oc_grok", name: "Grok Go", provider: "opencode", model: "opencode-go/grok-4.7", modeId: "build", thinkingOptionId: "xhigh" },
  ];
  const usage = [
    {
      providerId: "opencode-go",
      status: "available" as const,
      fetchedAt: "2026-12-31T13:08:43.645Z",
      refresh: null,
      windows: [
        { id: "weekly", label: "Weekly", remainingPct: 100, usedPct: 0, resetsAt: "2027-01-04T00:00:00.000Z" },
        { id: "monthly", label: "Monthly", remainingPct: 85, usedPct: 15, resetsAt: "2027-01-31T11:10:04.000Z" },
      ],
    },
  ];
  const settings: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    blockedProviders: [],
    unknownUsagePolicy: "skip",
    entries: listsOf({
      oc_google: { dev: ["primary"] },
      oc_anthropic: { dev: ["primary"] },
      oc_free: { dev: ["primary"] },
      oc_deepseek: { dev: ["primary", "light", "reader"] },
      oc_grok: { dev: ["light", "reader"] },
    }),
  };

  const primary = selectModels({ profiles: goProfiles, usage, settings, category: "dev", role: "primary", count: 5, nowMs: NOW });
  assert.deepEqual(ids(primary), ["oc_deepseek", "oc_grok"]);
  assert.equal(primary.picks[0].minRemainingPct, 85);
  assert.deepEqual(primary.picks[0].remaining, { fiveHour: null, weekly: 85 });
  for (const skippedId of ["oc_google", "oc_anthropic", "oc_free"]) {
    assert.ok(primary.skipped.some((s) => s.profileId === skippedId && s.reason.includes("usage unknown")), skippedId);
  }

  // Reader keeps build mode (plan does not block shell writes) and emits STRICTLY READ-ONLY warning.
  const reader = selectModels({ profiles: goProfiles, usage, settings, category: "dev", role: "reader", nowMs: NOW });
  assert.equal(reader.picks[0].profileId, "oc_deepseek");
  assert.equal(reader.picks[0].modeId, "build");
  assert.ok(reader.warnings.some((w) => w.includes("STRICTLY READ-ONLY")));
});

test("reviewOf and diverse treat opencode-go model companies (DeepSeek, Grok, GLM, Kimi, Qwen, MiniMax, Step) as distinct families", () => {
  const ocProfiles: RouterProfile[] = [
    { id: "oc_deepseek", name: "DeepSeek V4.1", provider: "opencode", model: "opencode-go/deepseek-v4.1-flash-fast", modeId: "build", thinkingOptionId: "max" },
    { id: "oc_deepseek_pro", name: "DeepSeek Pro", provider: "opencode", model: "opencode-go/deepseek-v4-pro", modeId: "build", thinkingOptionId: "max" },
    { id: "oc_grok", name: "Grok 4.7", provider: "opencode", model: "opencode-go/grok-4.7", modeId: "build", thinkingOptionId: "xhigh" },
    { id: "oc_glm", name: "GLM 5.4", provider: "opencode", model: "opencode-go/glm-5.4", modeId: "build", thinkingOptionId: null },
    { id: "oc_kimi", name: "Kimi K3", provider: "opencode", model: "opencode-go/kimi-k3", modeId: "build", thinkingOptionId: null },
    { id: "oc_qwen", name: "Qwen 4", provider: "opencode", model: "opencode-go/qwen4-max", modeId: "build", thinkingOptionId: null },
    { id: "oc_minimax", name: "MiniMax M4", provider: "opencode", model: "opencode-go/minimax-m4", modeId: "build", thinkingOptionId: null },
    { id: "oc_step", name: "Step 5", provider: "opencode", model: "opencode-go/step-5", modeId: "build", thinkingOptionId: null },
  ];
  const usage = [
    {
      providerId: "opencode-go",
      status: "available" as const,
      fetchedAt: "2026-12-31T13:08:43.645Z",
      refresh: null,
      windows: [{ id: "weekly", label: "Weekly", remainingPct: 90, usedPct: 10, resetsAt: "2027-01-04T00:00:00.000Z" }],
    },
  ];
  const settings: RouterSettings = {
    ...DEFAULT_ROUTER_SETTINGS,
    blockedProviders: [],
    entries: listsOf(Object.fromEntries(ocProfiles.map((p) => [p.id, { dev: ["primary", "advisor"] }]))),
  };

  // DeepSeek work reviewed by Grok (same opencode provider, different family) -> independent, no warning.
  const reviewDeepSeek = selectModels({
    profiles: [ocProfiles[0], ocProfiles[1], ocProfiles[2]],
    usage,
    settings,
    role: "advisor",
    author: { provider: "opencode", model: "opencode-go/deepseek-v4.1-flash-fast" },
    nowMs: NOW,
  });
  assert.equal(reviewDeepSeek.picks[0].profileId, "oc_grok");
  assert.deepEqual(reviewDeepSeek.warnings, []);

  // Reverse: Grok work reviewed by DeepSeek -> independent, no warning.
  const reviewGrok = selectModels({
    profiles: [ocProfiles[2], ocProfiles[0]],
    usage,
    settings,
    role: "advisor",
    author: { provider: "opencode", model: "opencode-go/grok-4.7" },
    nowMs: NOW,
  });
  assert.equal(reviewGrok.picks[0].profileId, "oc_deepseek");
  assert.deepEqual(reviewGrok.warnings, []);

  // Same family (DeepSeek Pro reviewing DeepSeek Flash) -> warned as NOT independent.
  const sameFamily = selectModels({
    profiles: [ocProfiles[1]],
    usage,
    settings,
    role: "advisor",
    author: { provider: "opencode", model: "opencode-go/deepseek-v4.1-flash-fast" },
    nowMs: NOW,
  });
  assert.equal(sameFamily.picks[0].profileId, "oc_deepseek_pro");
  assert.match(sameFamily.warnings.join(), NOT_INDEPENDENT);

  // diverse picks one from each distinct family before repeating DeepSeek.
  const diverse = selectModels({ profiles: ocProfiles, usage, settings, role: "diverse", count: 5, nowMs: NOW });
  assert.deepEqual(ids(diverse), ["oc_deepseek", "oc_grok", "oc_glm", "oc_kimi", "oc_qwen"]);
});
