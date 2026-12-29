// Urgent mobilization (긴급 투입): the one quota pool the user wants used up first. Apart from the policy, which it does not change.

import { z } from "zod";

export const UrgentStateSchema = z.object({
  /** A key of `quotaPoolKey`; null = nothing is mobilized. */
  activePoolKey: z.string().min(1).nullable(),
  activatedAt: z.string().nullable(),
});
export type UrgentState = z.infer<typeof UrgentStateSchema>;

export const NOT_URGENT: UrgentState = { activePoolKey: null, activatedAt: null };

/** Which activation this is: a change names the one it was made against. */
export const urgentRevision = ({ activePoolKey, activatedAt }: UrgentState): string =>
  activePoolKey === null ? "none" : `${activePoolKey}@${activatedAt ?? ""}`;
