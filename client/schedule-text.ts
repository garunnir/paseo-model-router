// A profile's schedule in words, and what the user types for one. No React here.

import type { ProfileSchedule, ScheduleState, ScheduleWindow } from "../shared/schedule.ts";

/** As shown, from Monday on; the numbers are those of `Date.getDay()`. */
export const WEEK: readonly { day: number; label: string }[] = ["월", "화", "수", "목", "금", "토", "일"].map((label, at) => ({ label, day: (at + 1) % 7 }));
export const DAY_PRESETS: readonly { label: string; days: readonly number[] }[] = [
  { label: "매일", days: [1, 2, 3, 4, 5, 6, 0] },
  { label: "평일", days: [1, 2, 3, 4, 5] },
  { label: "주말", days: [6, 0] },
];
export const isSameDays = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((day) => b.includes(day));

const daysText = (days: readonly number[]) =>
  DAY_PRESETS.find((preset) => isSameDays(preset.days, days))?.label ?? WEEK.filter(({ day }) => days.includes(day)).map(({ label }) => label).join("·");

/** "평일 10:00–13:00, 15:00–19:00 쉼" */
export function scheduleText({ mode, windows }: ProfileSchedule): string {
  const groups = new Map<string, string[]>();
  for (const { days, start, end, timezone } of windows) {
    const key = `${timezone === "UTC" ? "UTC " : ""}${daysText(days)}`;
    groups.set(key, [...(groups.get(key) ?? []), start === end ? `${start}부터 24시간` : `${start}–${end}`]);
  }
  return `${[...groups].map(([days, times]) => `${days} ${times.join(", ")}`).join(" / ")} ${mode === "block" ? "쉼" : "에만 씀"}`.replace(" 에만", "에만");
}

const clock = (time: Date) => `${String(time.getHours()).padStart(2, "0")}:${String(time.getMinutes()).padStart(2, "0")}`;
/** "13:00", "내일 06:00" or "월요일 10:00": a moment within the next week, by the clock of this device. */
function momentText(ms: number, nowMs: number): string {
  const time = new Date(ms);
  const now = new Date(nowMs);
  const days = Math.round((new Date(time.getFullYear(), time.getMonth(), time.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000);
  const day = days === 0 ? "" : days === 1 ? "내일 " : `${WEEK.find((one) => one.day === time.getDay())!.label}요일 `;
  return day + clock(time);
}

/** "쉬는 시간 (13:00 재개)" */
export const restText = ({ nextChangeAt }: ScheduleState, nowMs: number): string =>
  nextChangeAt === null ? "쉬는 시간 (재개 없음)" : `쉬는 시간 (${momentText(nextChangeAt, nowMs)} 재개)`;
/** What a schedule says of now, resting or not. */
export const stateText = (state: ScheduleState, nowMs: number): string =>
  !state.active ? restText(state, nowMs) : state.nextChangeAt === null ? "시간표 있음" : `${momentText(state.nextChangeAt, nowMs)}부터 쉼`;

/** "9", "930" and "9:30" are times too; midnight may be written 24:00. Null = no time. */
export function parseTime(text: string): string | null {
  const [, hours, minutes = "00"] = /^(\d{1,2})(?::?(\d{2}))?$/.exec(text.trim().replace("：", ":")) ?? [];
  if (hours === undefined || Number(minutes) > 59 || Number(hours) > 24 || (Number(hours) === 24 && Number(minutes) > 0)) return null;
  return `${String(Number(hours) % 24).padStart(2, "0")}:${minutes}`;
}

/** A schedule as it is being edited: the times are what the user has typed so far. */
export interface ScheduleDraft {
  mode: ProfileSchedule["mode"];
  windows: ScheduleWindow[];
}

export const draftOf = (saved: ProfileSchedule | undefined): ScheduleDraft =>
  saved ?? { mode: "block", windows: [{ days: [...DAY_PRESETS[1].days], start: "10:00", end: "13:00", timezone: "local" }] };

/** One more window: the days and the time zone are mostly those of the one before, and it starts where that one ends. */
export function addWindow(draft: ScheduleDraft): ScheduleDraft {
  const last = draft.windows.at(-1);
  if (!last) return { ...draft, windows: draftOf(undefined).windows };
  const start = parseTime(last.end) ?? "15:00";
  const end = `${String((Number(start.slice(0, 2)) + 2) % 24).padStart(2, "0")}${start.slice(2)}`;
  return { ...draft, windows: [...draft.windows, { ...last, days: [...last.days], start, end }] };
}

/** What is wrong with a window, for the user; null = nothing. */
export function windowProblem({ days, start, end }: ScheduleWindow): string | null {
  if (days.length === 0) return "요일을 하나 이상 고르세요.";
  return parseTime(start) && parseTime(end) ? null : "시간을 10:00처럼 적어 주세요.";
}

/** The schedule to save; null while a window is not complete. */
export function scheduleOf({ mode, windows }: ScheduleDraft): ProfileSchedule | null {
  if (windows.length === 0 || windows.some((window) => windowProblem(window))) return null;
  return { mode, windows: windows.map((window) => ({ ...window, start: parseTime(window.start)!, end: parseTime(window.end)! })) };
}

/** What the times alone do not show: an end on the next day, and what a UTC window is on this device's clock. */
export function windowNote({ start, end, timezone }: ScheduleWindow, nowMs: number): string {
  const [from, to] = [parseTime(start), parseTime(end)];
  if (!from || !to) return "";
  const notes = from === to ? [`${from}부터 24시간`] : to < from ? [`다음 날 ${to}까지`] : [];
  if (timezone === "UTC") {
    const now = new Date(nowMs);
    const here = (time: string) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), Number(time.slice(0, 2)), Number(time.slice(3))));
    const day = here(from);
    const shift = Math.sign(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) - Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()));
    notes.push(`이 기기 시간으로 ${shift > 0 ? "다음 날 " : shift < 0 ? "전날 " : ""}${clock(day)}–${clock(here(to))}`);
  }
  return notes.join(" · ");
}
