import assert from "node:assert/strict";
import { test } from "node:test";
import { type ProfileSchedule, ProfileScheduleSchema, type ScheduleWindow, scheduleState } from "./schedule.ts";

// 2027-01-04 is a Monday. Local times are made by `Date` itself, so the tests hold in any time zone.
type When = [day: number, hours?: number, minutes?: number];
const local = (...[day, hours = 0, minutes = 0]: When) => new Date(2027, 0, day, hours, minutes).getTime();
const utc = (day: number, hours = 0, minutes = 0) => Date.UTC(2027, 0, day, hours, minutes);
const WEEKDAYS = [1, 2, 3, 4, 5];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const window = (start: string, end: string, days = WEEKDAYS, timezone: ScheduleWindow["timezone"] = "local"): ScheduleWindow => ({ days, start, end, timezone });
const block = (...windows: ScheduleWindow[]): ProfileSchedule => ({ mode: "block", windows });
const allow = (...windows: ScheduleWindow[]): ProfileSchedule => ({ mode: "allow", windows });
const PEAK = [window("10:00", "13:00"), window("15:00", "19:00")];

const works = (nextChangeAt: number | null) => ({ active: true, nextChangeAt });
const rests = (nextChangeAt: number | null) => ({ active: false, nextChangeAt });

test("without a schedule a profile always works", () => {
  for (const none of [undefined, null]) assert.deepEqual(scheduleState(none, local(4, 11)), works(null));
});

test("two peak windows on weekdays: each start is in, each end is out, and the weekend is free", () => {
  const at = (...when: When) => scheduleState(block(...PEAK), local(...when));
  assert.deepEqual(at(4, 9, 59), works(local(4, 10)));
  assert.deepEqual(at(4, 10), rests(local(4, 13)));
  assert.deepEqual(scheduleState(block(...PEAK), local(4, 13) - 1), rests(local(4, 13)));
  assert.deepEqual(at(4, 13), works(local(4, 15)));
  assert.deepEqual(at(4, 15), rests(local(4, 19)));
  assert.deepEqual(at(4, 19), works(local(5, 10)));
  // Friday evening, Saturday and Sunday go on to Monday.
  for (const when of [[8, 19], [9, 11], [10, 16]] satisfies When[]) assert.deepEqual(at(...when), works(local(11, 10)));
});

test("allow is the other way round", () => {
  const at = (...when: When) => scheduleState(allow(...PEAK), local(...when));
  assert.deepEqual(at(4, 10), works(local(4, 13)));
  assert.deepEqual(at(4, 13), rests(local(4, 15)));
  assert.deepEqual(at(8, 19), rests(local(11, 10)));
  assert.deepEqual(at(9, 11), rests(local(11, 10)));
});

test("a window past midnight belongs to the day it starts on", () => {
  const friday = block(window("22:00", "06:00", [5]));
  assert.deepEqual(scheduleState(friday, local(8, 21, 59)), works(local(8, 22)));
  assert.deepEqual(scheduleState(friday, local(8, 23)), rests(local(9, 6)));
  assert.deepEqual(scheduleState(friday, local(9, 5, 59)), rests(local(9, 6)));
  assert.deepEqual(scheduleState(friday, local(9, 6)), works(local(15, 22)));
  // Friday's early morning is Thursday's night.
  assert.deepEqual(scheduleState(friday, local(8, 3)), works(local(8, 22)));
});

test("windows that touch or overlap are one rest, over midnight too", () => {
  assert.deepEqual(scheduleState(block(window("10:00", "13:00"), window("13:00", "15:00"), window("14:00", "16:00")), local(4, 11)), rests(local(4, 16)));
  assert.deepEqual(scheduleState(block(window("20:00", "00:00", [1]), window("00:00", "08:00", [2])), local(4, 21)), rests(local(5, 8)));
  // The weekend as two whole days.
  assert.deepEqual(scheduleState(block(window("00:00", "00:00", [6, 0])), local(9, 12)), rests(local(11)));
});

test("what covers the whole week never changes", () => {
  for (const always of [window("00:00", "00:00", EVERY_DAY), window("09:30", "09:30", EVERY_DAY)]) {
    assert.deepEqual(scheduleState(block(always), local(6, 12)), rests(null));
    assert.deepEqual(scheduleState(allow(always), local(6, 12)), works(null));
  }
  // All of it but one minute does.
  assert.deepEqual(scheduleState(block(window("00:00", "00:00", [1, 2, 3, 4, 5, 6]), window("00:01", "00:00", [0])), local(4)), rests(local(10)));
});

test("a UTC window goes by the UTC clock and its days, whatever the computer's", () => {
  const notice = block(window("16:00", "18:00", [1], "UTC"));
  assert.deepEqual(scheduleState(notice, utc(4, 15, 59)), works(utc(4, 16)));
  assert.deepEqual(scheduleState(notice, utc(4, 16)), rests(utc(4, 18)));
  assert.deepEqual(scheduleState(notice, utc(4, 18)), works(utc(11, 16)));
  // The same hours of the computer's clock are the same moments only where that clock is UTC.
  const sameClock = new Date(2027, 0, 4).getTimezoneOffset() === 0;
  assert.equal(scheduleState(block(window("16:00", "18:00", [1])), utc(4, 17)).active === false, sameClock);
  // Both kinds in one schedule.
  assert.deepEqual(scheduleState(block(window("16:00", "18:00", [1], "UTC"), window("10:00", "13:00", [3])), local(6, 11)), rests(local(6, 13)));
});

test("a schedule that says nothing clear is refused", () => {
  assert.ok(ProfileScheduleSchema.safeParse(block(...PEAK)).success);
  const wrong = [block(), block(window("10:00", "13:00", [])), block(window("10:00", "13:00", [1, 1])), block(window("10:00", "13:00", [7])), block(window("9:00", "13:00")), block(window("10:00", "24:00")), { mode: "off", windows: PEAK }, { windows: PEAK }];
  for (const schedule of wrong) assert.equal(ProfileScheduleSchema.safeParse(schedule).success, false, JSON.stringify(schedule));
});
