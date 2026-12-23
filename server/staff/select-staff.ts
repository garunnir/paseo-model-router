// Turns "have <nickname> do it" into the profiles of that employee.

import type { RouteDecision } from "../../shared/route.ts";
import { staffKey } from "../../shared/staff/staff-key.ts";
import { selectModels, type SelectModelsInput } from "../routing/select-models.ts";

/**
 * `selectModels` for one named employee; switched-off profiles, blocked providers and quota floors count as always.
 * At or below every quota floor nobody is picked: the user decides what happens then. `skipped` says why.
 */
export function selectStaff(input: Omit<SelectModelsInput, "named">, key: string): RouteDecision {
  const decision = selectModels({
    ...input,
    named: true,
    profiles: input.profiles.filter((profile) => staffKey(profile.model) === key),
  });
  const available = decision.picks.some((pick) => !pick.emergencyFallback);
  return available ? decision : { ...decision, picks: [], warnings: [] };
}
