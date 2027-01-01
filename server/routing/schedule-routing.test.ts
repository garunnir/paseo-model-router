// What a schedule does to who is picked: in the core, by name, for other plugins, and for a chat that is already open.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { DEFAULT_ROUTER_SETTINGS, ROUTER_SETTINGS_VERSION, type RouterSettings, RouterSettingsSchema } from "../../shared/policy.ts";
import { toAnswer } from "../../shared/route.ts";
import type { ProfileSchedule } from "../../shared/schedule.ts";
import { staffKey } from "../../shared/staff/staff-key.ts";
import { profileFor } from "../../shared/verdict.ts";
import { findFallback, findReviewer, pasPickAssistant, pasPickFallback, pasPickReviewer, pickDraft, readPasCandidates } from "../pas-pick.ts";
import { selectStaff } from "../staff/select-staff.ts";
import { testFolder } from "../test-folder.ts";
import { evaluateProfiles, unusableModel } from "./profile-rows.ts";
import { planReroute } from "./reroute.ts";
import { selectModels, type SelectModelsInput } from "./select-models.ts";
import { listTakeovers } from "./takeovers.ts";
import { listsOf, makeCliUsage, NOW, PROFILES } from "./test-fixtures.ts";

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
/** "HH:MM" in UTC, `hours` from `base`, and the day then. */
const clock = (base: number, hours: number) => ({ time: iso(base + hours * HOUR).slice(11, 16), day: new Date(base + hours * HOUR).getUTCDay() });
/** Rests from an hour before `base` for `hours` from it, to the minute. */
const restsFor = (hours: number, base = NOW): ProfileSchedule => ({
  mode: "block", windows: [{ days: [clock(base, -1).day], start: clock(base, -1).time, end: clock(base, hours).time, timezone: "UTC" }],
});
const never: ProfileSchedule = { mode: "block", windows: [{ days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "00:00", timezone: "UTC" }] };

const ROLES = { dev: ["primary", "advisor", "reader"], orche: ["primary"] } as const;
const on = { dev: [...ROLES.dev], orche: [...ROLES.orche] };
const settingsWith = (schedules?: RouterSettings["schedules"], patch: Partial<RouterSettings> = {}): RouterSettings => ({
  ...DEFAULT_ROUTER_SETTINGS, blockedProviders: [], entries: listsOf({ agy_claude: on, direct_claude: on, agy_neon: on, agy_carbon: on, codex_luna: on, opencode_neon: {} }), ...patch, ...(schedules ? { schedules } : {}),
});
const FULL = makeCliUsage({ agy3p5h: 90, agy3pWk: 90, agyGem5h: 90, agyGemWk: 90, claude5h: 90, claudeWk: 90 });
const ask = (schedules?: RouterSettings["schedules"], input: Partial<SelectModelsInput> = {}) =>
  selectModels({ profiles: PROFILES, usage: FULL, settings: settingsWith(schedules), nowMs: NOW, ...input });
const ids = (decision: { picks: { profileId: string }[] }) => decision.picks.map(({ profileId }) => profileId);

test("who rests is passed over for the next in the order, and the reason says until when", () => {
  const { picks, skipped, warnings, nextAvailableAt } = ask({ agy_claude: restsFor(2) });
  assert.equal(picks[0].profileId, "direct_claude");
  const reason = skipped.find(({ profileId }) => profileId === "agy_claude")!.reason;
  assert.match(reason, /^resting on its schedule, back at 20\d\d-\d\d-\d\dT[0-9]{2}:[0-9]{2}[+-][0-9]{2}:[0-9]{2}$/);
  assert.equal(Date.parse(reason.slice(-22)), NOW + 2 * HOUR);
  // Somebody was picked, so there is nothing to wait for.
  assert.deepEqual([warnings, nextAvailableAt], [[], undefined]);
  // The minute it is over they are first again.
  assert.equal(ask({ agy_claude: restsFor(2) }, { nowMs: NOW + 2 * HOUR }).picks[0].profileId, "agy_claude");
  // A schedule that works only in its windows, outside of them.
  assert.equal(ask({ agy_claude: { ...restsFor(2), mode: "allow" } }).picks[0].profileId, "agy_claude");
  assert.equal(ask({ agy_claude: { ...restsFor(2), mode: "allow" } }, { nowMs: NOW + 2 * HOUR }).picks[0].profileId, "direct_claude");
});

test("it holds for every category and role, for reviews and for a mobilized pool", () => {
  const schedules = { agy_claude: restsFor(1), agy_neon: restsFor(1) };
  for (const input of [{ role: "advisor" }, { role: "reader" }, { role: "diverse", count: 5 }, { category: "orche" }, { count: 5 }, { ignoreQuota: true, count: 5 }, { urgentPool: "antigravity:gemini" }] as const) {
    const picked = ids(ask(schedules, input));
    assert.ok(picked.length > 0 && !picked.some((id) => id in schedules), JSON.stringify([input, picked]));
  }
  // The reviewer is still of another family than the author.
  assert.equal(ask({ agy_neon: restsFor(1) }, { role: "advisor", author: { provider: "claude", model: "claude-opus-5-5" } }).picks[0].profileId, "agy_carbon");
});

test("a policy without schedules reads and picks as before", () => {
  const settings = settingsWith();
  assert.equal("schedules" in settings, false);
  assert.deepEqual(RouterSettingsSchema.parse(settings), settings);
  assert.equal(evaluateProfiles("dev", PROFILES, new Set(), FULL, settings, NOW).every(({ schedule }) => schedule === null), true);
  assert.deepEqual(ids(ask(undefined, { count: 5 })), ids(ask({}, { count: 5 })));
  // A schedule for a profile that is gone is kept and does nothing.
  assert.equal(RouterSettingsSchema.safeParse(settingsWith({ gone: restsFor(1) })).success, true);
  assert.equal(RouterSettingsSchema.safeParse(settingsWith({ agy_claude: { mode: "block", windows: [] } })).success, false);
});

test("when all rest, the answer says when the first one is back who could have been picked", () => {
  const all = { agy_claude: restsFor(3), direct_claude: restsFor(2), agy_neon: restsFor(5), agy_carbon: restsFor(5), codex_luna: never };
  const decision = ask(all);
  assert.deepEqual([decision.picks, decision.nextAvailableAt], [[], iso(NOW + 2 * HOUR)]);
  assert.match(decision.warnings.at(-1)!, /^Nobody is available for dev work\. .*resting on its schedule.*which never lets it work.*The first to be back from rest: /);
  assert.equal(toAnswer(decision).nextAvailableAt, iso(NOW + 2 * HOUR));
  // One without quota, switched off or excluded would not do then either.
  const spent = makeCliUsage({ agy3p5h: 90, agy3pWk: 90, agyGem5h: 90, agyGemWk: 90, claude5h: 90, claudeWk: 0 });
  assert.equal(ask(all, { usage: spent }).nextAvailableAt, iso(NOW + 3 * HOUR));
  assert.equal(ask(all, { excludeProviders: ["claude", "antigravity"] }).nextAvailableAt, undefined);
  // At the floor and at work comes before rest: the emergency fallback is as it was, and takes nobody who rests.
  const { direct_claude: _, ...others } = all;
  const emergency = ask(others, { usage: spent });
  assert.deepEqual([ids(emergency), emergency.picks[0].emergencyFallback, emergency.nextAvailableAt], [["direct_claude"], true, undefined]);
});

test("asked for by name they work while they rest, with a warning; one of their profiles at work comes first", () => {
  const input = { profiles: PROFILES, usage: FULL, nowMs: NOW };
  const opus = staffKey("claude-opus-5-5")!;
  const both = selectStaff({ ...input, settings: settingsWith({ agy_claude: restsFor(2), direct_claude: restsFor(2) }) }, opus);
  assert.deepEqual(ids(both), ["agy_claude"]);
  assert.equal(both.warnings.length, 1);
  assert.match(both.warnings[0], /^Claude Opus 5\.5 \(Antigravity\) is resting on its schedule, back at .*asked for by name.*tell the user/);
  assert.match(both.picks[0].reason, /resting on its schedule/);
  const one = selectStaff({ ...input, settings: settingsWith({ agy_claude: restsFor(2) }) }, opus);
  assert.deepEqual([ids(one), one.warnings], [["direct_claude"], []]);
  // A floor still counts, and so does the switch.
  const spent = makeCliUsage({ agy3p5h: 0, agy3pWk: 0, agyGem5h: 90, agyGemWk: 90, claude5h: 0, claudeWk: 0 });
  assert.deepEqual(ids(selectStaff({ ...input, usage: spent, settings: settingsWith({ agy_claude: restsFor(2) }) }, opus)), []);
  assert.deepEqual(ids(selectStaff({ ...input, settings: settingsWith({ opencode_neon: restsFor(2), agy_neon: restsFor(2) }) }, staffKey("gemini-4-neon")!)), ["agy_neon"]);
});

test("picked by hand, the profile that does not rest is the one pressed", () => {
  const rows = (schedules: RouterSettings["schedules"]) => evaluateProfiles("dev", PROFILES.slice(0, 2), new Set(), FULL, settingsWith(schedules), NOW);
  assert.equal(profileFor(rows({ agy_claude: restsFor(1) }), "antigravity")?.profile.id, "direct_claude");
  assert.equal(profileFor(rows({ agy_claude: restsFor(1), direct_claude: restsFor(1) }), "claude")?.profile.id, "direct_claude");
});

test("a chat stays on a model that begins to rest, and one that has to move does not go to somebody who rests", () => {
  const settings = settingsWith({ agy_claude: restsFor(1), agy_neon: restsFor(1) });
  const chat = { profiles: PROFILES, usage: FULL, settings, provider: "antigravity", model: "claude-opus-5-5", nowMs: NOW };
  assert.equal(unusableModel(chat, PROFILES, new Set(), settings), null);
  for (const floor of [true, false]) assert.deepEqual(planReroute({ ...chat, floor, requireOtherPool: true }), { kind: "ok" });
  assert.deepEqual(listTakeovers({ profiles: PROFILES, disabledProviders: new Set(), usage: FULL, settings, nowMs: NOW }).map(({ model }) => model), ["google-ai-plan/gemini-4-neon"]);
  const moved = planReroute({ ...chat, settings: { ...settings, blockedProviders: ["claude"] }, provider: "claude", floor: true, requireOtherPool: true });
  assert.equal(moved.kind === "move" && moved.target.profileId, "agy_carbon");
});

// The functions behind the RPCs read the clock themselves.
const host = (only: string[]) => ({
  config: { get: async () => ({ config: { agentProfiles: PROFILES.filter(({ id }) => only.includes(id)) } }) },
  providers: { listUsage: async () => ({ providers: ["antigravity", "claude", "codex"].map((providerId) => ({
    providerId, status: "available", windows: ["3p-5h", "3p-weekly", "gemini-5h", "gemini-weekly", "five_hour", "weekly"].map((id) => ({ id, label: id, remainingPct: 90 })),
  })) }) },
}) as never;
const homeWith = (schedules: RouterSettings["schedules"]) => {
  const home = testFolder();
  const folder = path.join(home, "plugin-settings", "model-router");
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "policy.json"), JSON.stringify({ version: ROUTER_SETTINGS_VERSION, values: settingsWith(schedules) }));
  return home;
};
/** On the minute, as a window ends on one. */
const now = Math.floor(Date.now() / 60_000) * 60_000;

test("other plugins get the next one, and when all rest the time the first is back", async () => {
  const paseo = host(["direct_claude", "agy_carbon"]);
  const some = homeWith({ direct_claude: restsFor(2, now) });
  const carbon = "antigravity/gemini-4-carbon";
  const work = { labels: { mr: "dev:delegated" }, spent: ["codex/gpt-6-luna"] };
  assert.equal((await pasPickAssistant(paseo, some)).launch?.provider, carbon);
  assert.equal((await findReviewer(paseo, some, "codex/gpt-6-luna")).launch?.provider, carbon);
  assert.equal((await findFallback(paseo, some, work)).launch?.provider, carbon);
  assert.deepEqual((await pickDraft(paseo, some)).launches.map(({ provider }) => provider), [carbon]);
  assert.deepEqual((await readPasCandidates(paseo, some)).map(({ profileId, eligible, blockedReason, nextAvailableAt }) => [profileId, eligible, blockedReason, nextAvailableAt]), [
    ["agy_carbon", true, null, undefined], ["direct_claude", false, "resting", iso(now + 2 * HOUR)],
  ]);

  const all = homeWith({ direct_claude: restsFor(2, now), agy_carbon: restsFor(3, now) });
  const back = iso(now + 2 * HOUR);
  const assistant = await pasPickAssistant(paseo, all);
  assert.deepEqual([assistant.launch, assistant.nextAvailableAt, assistant.warnings.length], [null, back, 1]);
  assert.deepEqual(await findReviewer(paseo, all, "codex/gpt-6-luna"), { launch: null, independent: false, nextAvailableAt: back });
  const draft = await pickDraft(paseo, all);
  assert.deepEqual([draft.launches, draft.nextAvailableAt], [[], back]);
  assert.deepEqual(await findFallback(paseo, all, work), { launch: null, nextAvailableAt: back });
  // Claude refused the work, so its being back is no help.
  assert.deepEqual(await findFallback(paseo, all, { ...work, spent: ["claude/claude-opus-5-5"] }), { launch: null, nextAvailableAt: iso(now + 3 * HOUR) });
  // Loaded as a file the answers keep their shape.
  assert.deepEqual([await pasPickReviewer(paseo, all, "codex/gpt-6-luna"), await pasPickFallback(paseo, all, work)], [null, null]);
});
