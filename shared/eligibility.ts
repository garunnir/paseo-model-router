// Which profile may do work, read by the screens.

import type { EffectiveProfileRow } from "./route.ts";
import { QUOTA_WINDOW_KINDS } from "./usage.ts";

/** Off in the router means off for the staff too: cards, sends and `pick_model` never hand out such a profile. */
export const isUsable = (row: EffectiveProfileRow) =>
  row.rule.enabled && !row.providerBlocked && !row.providerDisabledInConfig;

export const isAtFloor = (row: EffectiveProfileRow) =>
  QUOTA_WINDOW_KINDS.some((kind) => {
    const left = row.remaining[kind];
    return left !== null && left <= row.thresholds[kind];
  });

/**
 * The profile an employee works with when the user picks them by hand; `rows` are theirs, in priority order.
 * Quota left comes first, then the chat's own provider (`stayOn`: no history handover).
 */
export function profileFor(rows: readonly EffectiveProfileRow[], stayOn: string | null): EffectiveProfileRow | null {
  const score = (row: EffectiveProfileRow) =>
    (isAtFloor(row) ? 0 : 2) + (row.profile.provider === stayOn ? 1 : 0);
  return rows.filter(isUsable).reduce<EffectiveProfileRow | null>(
    (best, row) => (best && score(best) >= score(row) ? best : row),
    null,
  );
}
