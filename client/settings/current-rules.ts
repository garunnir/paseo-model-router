import type { ProfileRule } from "../../shared/policy.ts";
import type { EffectiveProfileRow } from "../../shared/route.ts";

/**
 * The rule of every profile in one category as saved now, in priority order. The preview comes back later than a save, so its rules only
 * fill in for profiles without one of their own; editing them instead would undo the save before. Of two rules for one
 * profile the first counts, as in routing.
 */
export function currentRules(entries: readonly ProfileRule[], rows: readonly EffectiveProfileRow[]): ProfileRule[] {
  const shown = new Map(rows.map((row) => [row.profile.id, row.rule]));
  const known = new Set<string>();
  const saved = entries.flatMap((entry) => {
    const rule = shown.get(entry.profileId);
    if (!rule || known.has(entry.profileId)) return [];
    known.add(entry.profileId);
    return [entry.roles.length > 0 ? entry : { ...entry, roles: rule.roles }];
  });
  return [...saved, ...rows.map((row) => row.rule).filter((rule) => !known.has(rule.profileId))];
}
