// What an employee is doing right now, and which of their pictures shows it.

import type { UrgentState } from "../urgent.ts";
import { quotaPoolKey } from "../quota-pools.ts";
import type { EffectiveProfileRow } from "../route.ts";
import { type Surplus, weeklySurplus } from "../surplus.ts";
import { isResting } from "../verdict.ts";
import type { StaffCard } from "./staff-card.ts";

/** The pictures of an employee, by their field in the roster. */
export const PORTRAIT_SLOTS = ["portrait", "restingPortrait", "busyPortrait", "urgentPortrait"] as const;
export type PortraitSlot = (typeof PORTRAIT_SLOTS)[number];

/** The first that applies, in this order: mobilized, at work, with quota to spare before its reset, none of these. */
export type StaffState = { kind: "urgent" } | { kind: "working" } | { kind: "resting"; surplus: Surplus } | { kind: "plain" };

/** `rows` = the employee's own profiles. Only one that may get work now counts: neither switched off nor at its floor nor resting by its schedule. */
export function staffState(
  rows: readonly EffectiveProfileRow[],
  working: boolean,
  { activePoolKey }: Pick<UrgentState, "activePoolKey">,
  nowMs: number,
): StaffState {
  const ready = rows.filter((row) => row.verdict === "ok" && !isResting(row));
  if (activePoolKey !== null && ready.some(({ profile }) => quotaPoolKey(profile.provider, profile.model) === activePoolKey)) return { kind: "urgent" };
  if (working) return { kind: "working" };
  const surpluses = ready.map((row) => weeklySurplus(row.windows.weekly, nowMs)).filter((surplus) => surplus !== null);
  if (surpluses.length === 0) return { kind: "plain" };
  return { kind: "resting", surplus: surpluses.reduce((best, next) => (next.headroomPct > best.headroomPct ? next : best)) };
}

const SLOT_OF: Record<StaffState["kind"], PortraitSlot> = {
  urgent: "urgentPortrait",
  working: "busyPortrait",
  resting: "restingPortrait",
  plain: "portrait",
};

/** The picture for a state: the usual one stands in for one that is missing. */
export function slotFor(card: StaffCard, kind: StaffState["kind"]): PortraitSlot {
  return card[SLOT_OF[kind]] === null ? "portrait" : SLOT_OF[kind];
}
