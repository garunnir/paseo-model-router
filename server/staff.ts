// Turns "have <nickname> do it" into the profiles of that employee's model line.

import type { RouteDecision, RouterProfile, RouterSettings } from "../shared/types.ts";
import { staffCard, staffKey, type Roster } from "../shared/staff.ts";
import { resolveEffectiveRules, selectModels, type SelectModelsInput } from "./router.ts";

/** `selectModels` for one named employee. At or below every quota floor nobody is picked: the user decides what happens then. */
export function selectStaff(
  input: Omit<SelectModelsInput, "settings"> & { settings: RouterSettings },
  key: string,
): RouteDecision {
  const decision = selectModels({ ...input, ...staffScope(input.profiles, input.settings, key) });
  return decision.picks.some((pick) => pick.emergencyFallback) ? { ...decision, picks: [], warnings: [] } : decision;
}

/**
 * Profiles and settings that keep `selectModels` on one employee.
 * Naming someone overrides the automatic-routing switch when all of their usable profiles are off;
 * blocked providers and quota floors still apply.
 */
function staffScope(
  profiles: readonly RouterProfile[],
  settings: RouterSettings,
  key: string,
): { profiles: RouterProfile[]; settings: RouterSettings } {
  const own = profiles.filter((profile) => staffKey(profile.model) === key);
  const blocked = new Set(settings.blockedProviders.map((p) => p.toLowerCase()));
  const rules = resolveEffectiveRules(own, settings);
  const usable = rules.some(({ profile, rule }) => rule.enabled && !blocked.has(profile.provider.toLowerCase()));
  return {
    profiles: own,
    settings: {
      ...settings,
      // The downgrade would hand Opus' work to Sonnet, another employee.
      lightDowngradeAgyClaudeToSonnet: false,
      entries: usable ? settings.entries : rules.map(({ rule }) => ({ ...rule, enabled: true })),
    },
  };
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
