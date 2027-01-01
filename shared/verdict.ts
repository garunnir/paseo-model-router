// Whether a profile may do work. The server decides it once per profile (server/routing/profile-rows.ts); everything else reads it.

import { z } from "zod";
import type { EffectiveProfileRow } from "./route.ts";
import type { ScheduleState } from "./schedule.ts";

/** The first that applies, in this order. */
export const VerdictSchema = z.enum(["provider-blocked", "provider-disabled", "off", "usage-unknown", "at-floor", "ok"]);
export type Verdict = z.infer<typeof VerdictSchema>;

/** The verdicts that keep a profile from any work, however much quota is left. */
export const UnusableSchema = VerdictSchema.extract(["provider-blocked", "provider-disabled", "off"]);
export type Unusable = z.infer<typeof UnusableSchema>;

/** What a chat runs on. Paseo names no profile for it, so this is all there is to find the profile by. */
export interface ChatModel {
  provider: string;
  model: string | null;
}

export const isSameModel = (a: ChatModel, b: ChatModel): boolean =>
  a.provider.toLowerCase() === b.provider.toLowerCase() && a.model === b.model;

/** What the user switched off stays off, picked by hand or not. Quota does not matter here: by hand the user may still use it up. */
export const isUsable = ({ verdict }: EffectiveProfileRow) =>
  verdict !== "provider-blocked" && verdict !== "provider-disabled" && verdict !== "off";

/** Whether the profile's schedule keeps it from new work just now. Apart from the verdict: work asked of it by name goes on, and so does a chat it is in. */
export const isResting = ({ schedule }: EffectiveProfileRow): boolean => schedule?.active === false;

/** When all of an employee's profiles that may work rest: the schedule by which the first of them is back. `rows` = theirs. */
export function restOf(rows: readonly EffectiveProfileRow[]): ScheduleState | null {
  const usable = rows.filter(isUsable);
  if (!usable.every(isResting)) return null;
  const back = ({ nextChangeAt }: ScheduleState) => nextChangeAt ?? Infinity;
  return usable.flatMap(({ schedule }) => schedule ?? []).sort((a, b) => back(a) - back(b) || 0)[0] ?? null;
}

/**
 * Why a chat may not go on with its model; `rows` are those of every category. Null while one profile that runs the model is
 * usable anywhere, and for a model no profile runs: nobody switched that off.
 */
export function unusable(rows: readonly EffectiveProfileRow[], model: ChatModel): Unusable | null {
  const own = rows.filter((row) => isSameModel(row.profile, model));
  return own.some(isUsable) ? null : (UnusableSchema.safeParse(own[0]?.verdict).data ?? null);
}

/**
 * The profile an employee works with when the user picks them by hand; `rows` are theirs, in priority order.
 * Quota left comes first, then one that is not resting, then the chat's own provider (`stayOn`: no history handover).
 */
export function profileFor(rows: readonly EffectiveProfileRow[], stayOn: string | null): EffectiveProfileRow | null {
  const score = (row: EffectiveProfileRow) =>
    (row.verdict === "at-floor" ? 0 : 4) + (isResting(row) ? 0 : 2) + (row.profile.provider === stayOn ? 1 : 0);
  return rows.filter(isUsable).reduce<EffectiveProfileRow | null>(
    (best, row) => (best && score(best) >= score(row) ? best : row),
    null,
  );
}
