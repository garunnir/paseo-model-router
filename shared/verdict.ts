// Whether a profile may do work. The server decides it once per profile (server/routing/profile-rows.ts); everything else reads it.

import { z } from "zod";
import type { EffectiveProfileRow } from "./route.ts";

/** The first that applies, in this order. */
export const VerdictSchema = z.enum(["provider-blocked", "provider-disabled", "off", "usage-unknown", "at-floor", "ok"]);
export type Verdict = z.infer<typeof VerdictSchema>;

/** What the user switched off stays off, picked by hand or not. Quota does not matter here: by hand the user may still use it up. */
export const isUsable = ({ verdict }: EffectiveProfileRow) =>
  verdict !== "provider-blocked" && verdict !== "provider-disabled" && verdict !== "off";

/**
 * The profile an employee works with when the user picks them by hand; `rows` are theirs, in priority order.
 * Quota left comes first, then the chat's own provider (`stayOn`: no history handover).
 */
export function profileFor(rows: readonly EffectiveProfileRow[], stayOn: string | null): EffectiveProfileRow | null {
  const score = (row: EffectiveProfileRow) =>
    (row.verdict === "at-floor" ? 0 : 2) + (row.profile.provider === stayOn ? 1 : 0);
  return rows.filter(isUsable).reduce<EffectiveProfileRow | null>(
    (best, row) => (best && score(best) >= score(row) ? best : row),
    null,
  );
}
