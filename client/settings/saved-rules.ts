import type { ProfileRule } from "../../shared/policy.ts";

/**
 * The list to save after an edit: the rules on screen in their order, then the saved rules of profiles that are not on
 * it. A profile Paseo does not list now keeps what the user chose for it: back under the same id, a missing rule would
 * switch it on in development.
 */
export function withUnseen(saved: readonly ProfileRule[], onScreen: readonly ProfileRule[]): ProfileRule[] {
  const seen = new Set(onScreen.map((rule) => rule.profileId));
  return [...onScreen, ...saved.filter((rule) => !seen.has(rule.profileId))];
}
