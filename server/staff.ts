// Turns "have <nickname> do it" into the profiles of that employee.

import type { DelegateRole, RouteDecision, RouterSettings } from "../shared/types.ts";
import { staffCard, staffKey, type Roster } from "../shared/staff.ts";
import { selectModels, type SelectModelsInput } from "./router.ts";

/**
 * `selectModels` for one named employee; switched-off profiles, blocked providers and quota floors count as always.
 * At or below every quota floor nobody is picked: the user decides what happens then.
 */
export function selectStaff(
  input: Omit<SelectModelsInput, "settings" | "role"> & { settings: RouterSettings; role?: DelegateRole },
  key: string,
): RouteDecision {
  const decision = selectModels({
    ...input,
    profiles: input.profiles.filter((profile) => staffKey(profile.model) === key),
    // The downgrade would hand Opus' work to Sonnet, another employee.
    settings: { ...input.settings, lightDowngradeAgyClaudeToSonnet: false },
  });
  return decision.picks.some((pick) => pick.emergencyFallback) ? { ...decision, picks: [], warnings: [] } : decision;
}

/** Nicknames for the system prompt; null while the user has named nobody. Names only, no persona. */
export function staffPrompt(roster: Roster): string | null {
  const named = Object.keys(roster.staff)
    .map((key) => staffCard(roster, key))
    .filter((card) => card.nickname);
  if (named.length === 0) return null;
  const list = named.map((card) => `${card.nickname} = ${card.modelLabel}`).join(", ");
  return `Staff nicknames the user gave to models: ${list}. When the user assigns work to one of them, call \`pick_model\` with \`staff\` set to that nickname. Nicknames are labels only: do not adopt a persona.`;
}
