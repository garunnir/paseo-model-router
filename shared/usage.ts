// Quota usage as Paseo reports it, and the two kinds of quota window.

import { z } from "zod";

/**
 * Quota windows fall into two buckets with separate floors:
 * - fiveHour: short windows (< 1 day: 5h / session) that reset within hours.
 * - weekly:   long windows (>= 1 day: weekly, per-model weekly, 30-day) that reset in days.
 */
export const QuotaWindowKindSchema = z.enum(["fiveHour", "weekly"]);
export type QuotaWindowKind = z.infer<typeof QuotaWindowKindSchema>;
export const QUOTA_WINDOW_KINDS: readonly QuotaWindowKind[] = ["fiveHour", "weekly"];

const DAY_SECONDS = 86400;

export function quotaWindowKind(window: {
  id: string;
  label: string;
  durationSeconds?: number | null;
}): QuotaWindowKind {
  if (typeof window.durationSeconds === "number" && Number.isFinite(window.durationSeconds)) {
    return window.durationSeconds < DAY_SECONDS ? "fiveHour" : "weekly";
  }
  const hay = `${window.id} ${window.label}`.toLowerCase();
  const seconds = /\b(\d+)s\b/.exec(hay);
  if (seconds) return Number(seconds[1]) < DAY_SECONDS ? "fiveHour" : "weekly";
  if (/week|day|month|\d+d\b/.test(hay)) return "weekly";
  return "fiveHour";
}

export const NormalizedUsageWindowSchema = z.object({
  id: z.string(),
  label: z.string(),
  remainingPct: z.number().nullable(),
  usedPct: z.number().nullable(),
  resetsAt: z.string().nullable(),
  durationSeconds: z.number().nullable().optional(),
});
export type NormalizedUsageWindow = z.infer<typeof NormalizedUsageWindowSchema>;

export const NormalizedUsageProviderSchema = z.object({
  providerId: z.string(),
  status: z.enum(["available", "unavailable", "unknown"]),
  fetchedAt: z.string().nullable(),
  refresh: z.string().nullable().optional(),
  windows: z.array(NormalizedUsageWindowSchema),
});
export type NormalizedUsageProvider = z.infer<typeof NormalizedUsageProviderSchema>;

export const MatchedQuotaWindowSchema = z.object({
  id: z.string(),
  label: z.string(),
  kind: QuotaWindowKindSchema,
  remainingPct: z.number(),
  resetsAt: z.string().nullable(),
  /** Null = Paseo does not say. */
  durationSeconds: z.number().nullable(),
});
export type MatchedQuotaWindow = z.infer<typeof MatchedQuotaWindowSchema>;

export const QuotaRemainingSchema = z.object({
  fiveHour: z.number().nullable(),
  weekly: z.number().nullable(),
});
export type QuotaRemaining = z.infer<typeof QuotaRemainingSchema>;

/** Per kind the window with the least left, which is the one that limits; null = no window of that kind. */
export const LimitingWindowsSchema = z.object({
  fiveHour: MatchedQuotaWindowSchema.nullable(),
  weekly: MatchedQuotaWindowSchema.nullable(),
});
export type LimitingWindows = z.infer<typeof LimitingWindowsSchema>;
