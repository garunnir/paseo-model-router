// Quota that would lapse unused: more of a week's quota is left than of the week itself.

import type { MatchedQuotaWindow } from "./usage.ts";

const WEEK_SECONDS = 7 * 86_400;
/** Points of quota beyond the time left from which it counts as to spare. */
export const SURPLUS_PCT = 20;

export interface Surplus {
  /** Points by which the quota left exceeds the share of the week left. */
  headroomPct: number;
  resetsAt: string;
}

/** Null for a window that is not exactly a week long (as Paseo states it), or whose reset is unknown or past. */
export function weeklyHeadroom(window: MatchedQuotaWindow | null | undefined, nowMs: number): Surplus | null {
  if (!window?.resetsAt || window.durationSeconds !== WEEK_SECONDS) return null;
  const leftMs = Date.parse(window.resetsAt) - nowMs;
  if (!(leftMs > 0)) return null;
  const windowRemainingPct = Math.min(100, (leftMs / (WEEK_SECONDS * 1000)) * 100);
  return { headroomPct: window.remainingPct - windowRemainingPct, resetsAt: window.resetsAt };
}

/** The same, only when it is enough to speak of. */
export function weeklySurplus(window: MatchedQuotaWindow | null | undefined, nowMs: number): Surplus | null {
  const headroom = weeklyHeadroom(window, nowMs);
  return headroom && headroom.headroomPct >= SURPLUS_PCT ? headroom : null;
}
