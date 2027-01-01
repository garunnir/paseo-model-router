import type { ProfileRule, RouterSettings } from "../../shared/policy.ts";

/** The document to save after an edit. A key patched to undefined is left out: Paseo does not save a document that holds one. */
export const withPatch = (values: RouterSettings, patch: Partial<RouterSettings>): RouterSettings =>
  Object.fromEntries(Object.entries({ ...values, ...patch }).filter(([, value]) => value !== undefined)) as RouterSettings;

/**
 * The list to save after an edit: the saved list, where the rules on screen take, in their order, the places of the
 * profiles that are on it; one that had no saved rule comes last. A profile Paseo does not list now keeps what the
 * user chose for it and its place: back under the same id, a missing rule would switch it on in development, and a
 * rule moved to the end would cost it its priority.
 */
export function withUnseen(saved: readonly ProfileRule[], onScreen: readonly ProfileRule[]): ProfileRule[] {
  const seen = new Set(onScreen.map((rule) => rule.profileId));
  const next = [...onScreen];
  return [...saved.flatMap((rule) => (seen.has(rule.profileId) ? next.splice(0, 1) : [rule])), ...next];
}
