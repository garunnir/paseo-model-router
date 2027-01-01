// When a profile works: the windows the user has set for it, and whether it rests at a given moment.

import { z } from "zod";

/** As `Date.getDay()` counts them: 0 = Sunday. */
const WeekdaySchema = z.number().int().min(0).max(6);
const TimeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "HH:MM");

export const ScheduleWindowSchema = z.strictObject({
  /** The days it starts on, in its own time zone. What runs past midnight belongs to the day it started on. */
  days: z.array(WeekdaySchema).min(1).refine((days) => new Set(days).size === days.length, "a day is listed twice"),
  start: TimeSchema,
  /** No longer in the window. At or before `start` = on the next day, so the same time twice is a whole day. */
  end: TimeSchema,
  /** `local` = the time zone of the computer the daemon runs on. */
  timezone: z.enum(["local", "UTC"]),
});
export type ScheduleWindow = z.infer<typeof ScheduleWindowSchema>;

/** `block` = it rests in the windows; `allow` = it works in them alone. Without a window there is no schedule to save. */
export const ProfileScheduleSchema = z.strictObject({
  mode: z.enum(["block", "allow"]),
  windows: z.array(ScheduleWindowSchema).min(1),
});
export type ProfileSchedule = z.infer<typeof ProfileScheduleSchema>;

export const ScheduleStateSchema = z.object({
  /** False = it rests. */
  active: z.boolean(),
  /** In ms, when `active` turns; null = never. */
  nextChangeAt: z.number().nullable(),
});
export type ScheduleState = z.infer<typeof ScheduleStateSchema>;

/** Windows repeat by the week: what holds for more than 8 days from now, a change of the clocks included, holds for good. */
const FOR_GOOD_MS = 8 * 86_400_000;
const LAST_DAY = 9;

/** The times a window covers from yesterday's on, each [start, end). */
function spansOf({ days, start, end, timezone }: ScheduleWindow, nowMs: number): [number, number][] {
  const now = new Date(nowMs);
  const isUtc = timezone === "UTC";
  const [year, month, date, weekday] = isUtc
    ? [now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCDay()]
    : [now.getFullYear(), now.getMonth(), now.getDate(), now.getDay()];
  const at = (day: number, time: string) => {
    const [hours, minutes] = time.split(":").map(Number);
    return isUtc ? Date.UTC(year, month, date + day, hours, minutes) : new Date(year, month, date + day, hours, minutes).getTime();
  };
  const spans: [number, number][] = [];
  for (let day = -1; day <= LAST_DAY; day++) {
    if (days.includes((weekday + day + 7) % 7)) spans.push([at(day, start), at(end <= start ? day + 1 : day, end)]);
  }
  return spans;
}

export function scheduleState(schedule: ProfileSchedule | null | undefined, nowMs: number): ScheduleState {
  if (!schedule) return { active: true, nextChangeAt: null };
  const spans = schedule.windows.flatMap((window) => spansOf(window, nowMs));
  // Windows that touch or overlap are one: it ends where no other goes on.
  const endOf = (from: number): number => {
    const until = Math.max(from, ...spans.filter(([start, end]) => start <= from && from < end).map(([, end]) => end));
    return until === from ? from : endOf(until);
  };
  const end = endOf(nowMs);
  const inWindow = end > nowMs;
  const next = inWindow ? end : Math.min(...spans.map(([start]) => start).filter((start) => start > nowMs));
  return { active: inWindow === (schedule.mode === "allow"), nextChangeAt: next - nowMs > FOR_GOOD_MS ? null : next };
}
