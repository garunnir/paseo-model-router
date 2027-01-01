import assert from "node:assert/strict";
import { test } from "node:test";
import type { EffectiveProfileRow } from "../route.ts";
import { weeklyHeadroom, weeklySurplus } from "../surplus.ts";
import { NOT_URGENT } from "../urgent.ts";
import { restOf } from "../verdict.ts";
import { ROSTER_VERSION, RosterSchema } from "./roster.ts";
import { staffCard, staffKeys } from "./staff-card.ts";
import { PORTRAIT_SLOTS, slotFor, staffState } from "./staff-state.ts";

const NOW = Date.parse("2026-12-29T00:00:00.000Z");
const DAY = 86_400_000;
const week = (remainingPct: number, daysLeft: number, durationSeconds: number | null = 604_800) => ({
  id: "weekly", label: "Weekly", kind: "weekly" as const, remainingPct, durationSeconds, resetsAt: new Date(NOW + daysLeft * DAY).toISOString(),
});
const row = (weekly: ReturnType<typeof week> | null, verdict = "ok", provider = "claude", model = "claude-opus-5-6") =>
  ({ profile: { id: provider, provider, model }, verdict, windows: { fiveHour: null, weekly } }) as unknown as EffectiveProfileRow;

test("a week's quota is to spare from 20 points above the time left", () => {
  // Half of the week is left.
  assert.equal(weeklySurplus(week(70, 3.5), NOW)?.headroomPct, 20);
  assert.equal(weeklySurplus(week(69.9, 3.5), NOW), null);
  assert.equal(weeklyHeadroom(week(40, 3.5), NOW)?.headroomPct, -10);
  // A reset further away than the week is long counts as a whole week.
  assert.equal(weeklyHeadroom(week(100, 9), NOW)?.headroomPct, 0);
});

test("a window that is no week, is past its reset or names none has nothing to spare", () => {
  for (const window of [week(100, 1, 2_592_000), week(100, 1, 18_000), week(100, 1, null), week(100, 0), week(100, -1), { ...week(100, 1), resetsAt: null }, { ...week(100, 1), resetsAt: "soon" }, null]) {
    assert.equal(weeklyHeadroom(window, NOW), null, JSON.stringify(window));
  }
});

test("mobilized comes before at work, at work before rest, and only a profile that may get work counts", () => {
  const spare = row(week(90, 1));
  const kind = (rows: EffectiveProfileRow[], working: boolean, activePoolKey: string | null) => staffState(rows, working, { activePoolKey }, NOW).kind;
  assert.equal(kind([spare], true, "claude"), "urgent");
  assert.equal(kind([spare], true, "codex"), "working");
  assert.equal(kind([spare], false, "codex"), "resting");
  assert.equal(kind([row(week(50, 6))], false, null), "plain");
  // On, but without work to get: not switched off.
  for (const verdict of ["at-floor", "usage-unknown"]) assert.equal(kind([row(week(90, 1), verdict)], false, "claude"), "plain", verdict);
  const offDuty = { ...spare, schedule: { active: false, nextChangeAt: NOW + DAY } };
  assert.deepEqual([kind([offDuty], false, "claude"), kind([offDuty], true, "claude")], ["inactive", "working"]);
  // All of them rest: the first to be back is told of. One at work, or none that may work: nothing.
  const later = { ...offDuty, schedule: { active: false, nextChangeAt: null } };
  assert.deepEqual([restOf([later, offDuty]), restOf([offDuty, spare]), restOf([{ ...offDuty, verdict: "off" }]), restOf([])], [offDuty.schedule, null, null, null]);
  // Antigravity's two pools are two.
  const gemini = row(null, "ok", "antigravity", "gemini-4-neon");
  assert.deepEqual([kind([gemini], false, "antigravity:gemini"), kind([gemini], false, "antigravity:3p")], ["urgent", "plain"]);
  // The best of several providers is the one shown.
  const best = staffState([row(week(60, 1)), row(week(95, 1), "ok", "antigravity")], false, NOT_URGENT, NOW);
  assert.equal(best.kind === "resting" && Math.round(best.surplus.headroomPct), 81);
});

test("inactive is who has profiles of which each is switched off or rests by its schedule", () => {
  const spare = row(week(90, 1));
  const kind = (rows: EffectiveProfileRow[], working = false, activePoolKey: string | null = null) => staffState(rows, working, { activePoolKey }, NOW).kind;
  const off = ["off", "provider-disabled", "provider-blocked"].map((verdict) => row(week(90, 1), verdict));
  const resting = (one: EffectiveProfileRow) => ({ ...one, schedule: { active: false, nextChangeAt: NOW + DAY } });
  const onDuty = { ...spare, schedule: { active: true, nextChangeAt: NOW + DAY } };
  const atFloor = row(week(5, 1), "at-floor");
  for (const one of off) assert.equal(kind([one], false, "claude"), "inactive", one.verdict);
  assert.equal(kind([...off, resting(spare)]), "inactive");
  assert.equal(kind([resting(atFloor)]), "inactive");
  // At work on a chat that goes on.
  assert.equal(kind(off, true), "working");
  // One that is on and on duty is enough: what it shows is as without the others.
  assert.equal(kind([...off, resting(spare), onDuty]), "resting");
  assert.equal(kind([...off, spare], false, "claude"), "urgent");
  assert.equal(kind([...off, atFloor]), "plain");
  assert.equal(kind([resting(spare), row(null, "usage-unknown")]), "plain");
  // No profile runs the model any more.
  assert.equal(kind([]), "plain");
});

test("v1 keeps the working picture and falls back directly to the usual picture for missing states", () => {
  const portrait = "data:image/webp;base64,AAAA";
  const busyPortrait = "data:image/webp;base64,BBBB";
  assert.equal(ROSTER_VERSION, 1);
  const roster = RosterSchema.parse({ staff: {
    "claude-opus-5-6": { nickname: "오푸스", portrait },
    "claude-opus-5-5": { busyPortrait },
    "claude-opus-5-1": {},
  } });
  assert.deepEqual(roster.staff["claude-opus-5-6"], { nickname: "오푸스", portrait, restingPortrait: null, busyPortrait: null, urgentPortrait: null, inactivePortrait: null });
  const usual = staffCard(roster, "claude-opus-5-6");
  for (const kind of ["urgent", "working", "inactive", "resting", "plain"] as const) {
    assert.equal(slotFor(usual, kind), "portrait");
  }
  const card = staffCard(roster, "claude-opus-5-5");
  assert.equal(card[slotFor(card, "working")], busyPortrait);
  assert.equal(card[slotFor(card, "urgent")], null);
  assert.deepEqual(staffKeys(roster, []), ["claude-opus-5-6", "claude-opus-5-5"]);
  assert.throws(() => RosterSchema.parse({ staff: { a: { restingPortrait: "https://example.com/a.png" } } }));
});

test("each roster state selects its own picture and any one picture alone keeps an employee listed", () => {
  const pictures = {
    portrait: "data:image/webp;base64,AAAA",
    restingPortrait: "data:image/webp;base64,BBBB",
    busyPortrait: "data:image/webp;base64,CCCC",
    urgentPortrait: "data:image/webp;base64,DDDD",
    inactivePortrait: "data:image/webp;base64,EEEE",
  };
  const roster = RosterSchema.parse({ staff: {
    "claude-opus-5-6": pictures,
  } });
  for (const slot of PORTRAIT_SLOTS) {
    assert.deepEqual(staffKeys(RosterSchema.parse({ staff: { a: { [slot]: pictures[slot] }, b: {} } }), []), ["a"], slot);
  }
  const card = staffCard(roster, "claude-opus-5-6");
  assert.equal(card[slotFor(card, "urgent")], pictures.urgentPortrait);
  assert.equal(card[slotFor(card, "working")], pictures.busyPortrait);
  assert.equal(card[slotFor(card, "inactive")], pictures.inactivePortrait);
  assert.equal(card[slotFor(card, "resting")], pictures.restingPortrait);
  assert.equal(card[slotFor(card, "plain")], pictures.portrait);
});
