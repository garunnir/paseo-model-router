import assert from "node:assert/strict";
import { test } from "node:test";
import { type ProfileSchedule, ProfileScheduleSchema } from "../shared/schedule.ts";
import { addWindow, draftOf, parseTime, restText, scheduleOf, scheduleText, stateText, windowNote, windowProblem } from "./schedule-text.ts";

const at = (day: number, hours: number, minutes = 0) => new Date(2027, 0, day, hours, minutes).getTime();
const peak: ProfileSchedule = { mode: "block", windows: [
  { days: [1, 2, 3, 4, 5], start: "10:00", end: "13:00", timezone: "local" },
  { days: [5, 4, 3, 2, 1], start: "15:00", end: "19:00", timezone: "local" },
] };

test("a schedule in one line: windows of the same days together, UTC named", () => {
  assert.equal(scheduleText(peak), "평일 10:00–13:00, 15:00–19:00 쉼");
  const night = { days: [3, 1, 0], start: "22:00", end: "06:00", timezone: "UTC" } as const;
  assert.equal(scheduleText({ mode: "allow", windows: [{ ...night, days: [...night.days] }, { days: [6, 0], start: "00:00", end: "00:00", timezone: "local" }] }), "UTC 월·수·일 22:00–06:00 / 주말 00:00부터 24시간에만 씀");
});

test("the badge names the time alone today, and the day otherwise", () => {
  const rest = (nextChangeAt: number | null) => restText({ active: false, nextChangeAt }, at(8, 11));
  assert.deepEqual([rest(at(8, 13)), rest(at(9, 6)), rest(at(11, 10)), rest(null)], ["쉬는 시간 (13:00 재개)", "쉬는 시간 (내일 06:00 재개)", "쉬는 시간 (월요일 10:00 재개)", "쉬는 시간 (재개 없음)"]);
  assert.equal(stateText({ active: true, nextChangeAt: at(8, 15) }, at(8, 14)), "15:00부터 쉼");
  assert.equal(stateText({ active: true, nextChangeAt: null }, at(8, 14)), "시간표 있음");
  assert.equal(stateText({ active: false, nextChangeAt: at(8, 15) }, at(8, 14)), "쉬는 시간 (15:00 재개)");
});

test("times are taken as people write them", () => {
  assert.deepEqual(["9", "09", "930", "1030", "9:05", " 22:00 ", "24:00", "0"].map(parseTime), ["09:00", "09:00", "09:30", "10:30", "09:05", "22:00", "00:00", "00:00"]);
  assert.deepEqual(["", "25", "24:30", "10:60", "10:5", "ten", "10:00:00"].map(parseTime), Array(7).fill(null));
});

test("what is saved of a draft is a schedule the router reads, and nothing while a window is not complete", () => {
  const first = draftOf(undefined);
  assert.deepEqual([first.mode, first.windows.length, first.windows[0].timezone], ["block", 1, "local"]);
  const two = addWindow({ ...first, windows: [{ ...first.windows[0], start: "9", end: "1730" }] });
  const saved = scheduleOf(two)!;
  assert.deepEqual(saved.windows.map(({ start, end }) => [start, end]), [["09:00", "17:30"], ["17:30", "19:30"]]);
  assert.ok(ProfileScheduleSchema.safeParse(saved).success);
  assert.deepEqual(draftOf(peak), peak);
  assert.ok(ProfileScheduleSchema.safeParse(scheduleOf(addWindow({ mode: "allow", windows: [] }))).success);
  for (const broken of [{ days: [] }, { start: "" }, { end: "26" }]) {
    const window = { ...peak.windows[0], ...broken };
    assert.ok(windowProblem(window));
    assert.equal(scheduleOf({ mode: "block", windows: [peak.windows[1], window] }), null);
  }
  assert.equal(scheduleOf({ mode: "block", windows: [] }), null);
});

test("a window says where it ends, and a UTC one what it is on this device", () => {
  const note = (start: string, end: string, timezone: "local" | "UTC" = "local") => windowNote({ days: [1], start, end, timezone }, at(4, 12));
  assert.deepEqual([note("10:00", "13:00"), note("22:00", "6"), note("0", "24:00"), note("", "1")], ["", "다음 날 06:00까지", "00:00부터 24시간", ""]);
  const now = new Date(at(4, 12));
  const here = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12));
  assert.ok(note("12:00", "13:00", "UTC").includes(`${String(here.getHours()).padStart(2, "0")}:${String(here.getMinutes()).padStart(2, "0")}–`));
});
