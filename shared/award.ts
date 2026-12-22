// 이달의 직원: the employee with the lowest regression rate among a month's matured code sessions.
// Counts come from model-eval (Project_Pictureless, `months`), per model id; who a model id is and who wins is decided here.

import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { staffKey } from "./staff.ts";

const Count = z.number().int().nonnegative();

export const MonthRecordSchema = z.object({
  v: z.literal(1),
  /** "2026-12" */
  month: z.string().regex(/^\d{4}-\d{2}$/),
  /** Every session of the month has had its days to show a regression; the file no longer changes. */
  final: z.boolean(),
  finalAt: z.string(),
  minSample: Count,
  /** Missing evidence that keeps the month open. */
  gaps: z.array(z.string()).default([]),
  models: z.array(
    z.object({ model: z.string(), sessions: Count, regressed: Count, pending: Count, large: Count, continued: Count }),
  ),
});
export type MonthRecord = z.infer<typeof MonthRecordSchema>;

export const staffRecordRpc = defineRpc({
  name: "staff.record",
  input: z.object({}),
  /** Oldest month first. `unreadable`: file names left out. */
  output: z.object({ months: z.array(MonthRecordSchema), unreadable: z.array(z.string()) }),
});

export interface StaffScore {
  key: string;
  /** Matured code sessions, and how many of them regressed. */
  sessions: number;
  regressed: number;
  pending: number;
  large: number;
}

/** One score per employee: the same model through several providers is one person. A bare alias without a version is nobody. */
export function monthScores(record: MonthRecord): StaffScore[] {
  const scores = new Map<string, StaffScore>();
  for (const row of record.models) {
    const key = staffKey(row.model);
    if (!key || !/\d/.test(key)) continue;
    const score = scores.get(key) ?? { key, sessions: 0, regressed: 0, pending: 0, large: 0 };
    score.sessions += row.sessions;
    score.regressed += row.regressed;
    score.pending += row.pending;
    score.large += row.large;
    scores.set(key, score);
  }
  return [...scores.values()];
}

/** Null until the month is final, or when nobody has enough sessions. Equal rates: more sessions wins. */
export function winnerOf(record: MonthRecord): StaffScore | null {
  if (!record.final) return null;
  const candidates = monthScores(record).filter((s) => s.sessions > 0 && s.sessions >= record.minSample);
  candidates.sort((a, b) => a.regressed / a.sessions - b.regressed / b.sessions || b.sessions - a.sessions || a.key.localeCompare(b.key));
  return candidates[0] ?? null;
}

/** "2026-12" is "2026년 12월". */
export function monthLabel(month: string): string {
  const [year, number] = month.split("-").map(Number);
  return `${year}년 ${number}월`;
}

/** The card's line for one month; null when the employee did no code work in it. */
export function scoreLine(record: MonthRecord, key: string): string | null {
  const score = monthScores(record).find((s) => s.key === key);
  if (!score || score.sessions + score.pending === 0) return null;
  const month = `${Number(record.month.slice(5))}월 회귀`;
  if (score.sessions === 0) return `${month} 집계 대기 (${score.pending}건)`;
  return [
    `${month} ${Math.round((100 * score.regressed) / score.sessions)}% (${score.regressed}/${score.sessions})`,
    ...(score.large > 0 ? [`큰 작업 ${score.large}건`] : []),
    ...(score.pending > 0 ? [`대기 ${score.pending}건`] : []),
    ...(record.final ? (score.sessions < record.minSample ? ["건수 부족"] : []) : ["잠정"]),
  ].join(" · ");
}
