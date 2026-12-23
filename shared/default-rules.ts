// The rule a profile gets in a category until the user has set one.

import type { Category, ProfileRole, ProfileRule } from "./policy.ts";
import type { RouterProfile } from "./route.ts";

/** On in development only: which models are good at the rest is the user's to say. */
export const defaultRule = (profile: RouterProfile, category: Category, blockedProviders: readonly string[]): ProfileRule => ({
  profileId: profile.id,
  enabled: category === "dev" && inferDefaultEnabled(profile, blockedProviders),
  roles: category === "dev" ? inferDevRoles(profile) : ["primary"],
});

function inferDevRoles(profile: Pick<RouterProfile, "provider" | "model" | "name">): ProfileRole[] {
  const haystack = `${profile.provider}/${profile.model ?? ""} ${profile.name}`.toLowerCase();
  if (/(?:^|[-_/\s])(carbon|sonnet|haiku|flash|mini|lite)(?:$|[-_/\s])/.test(haystack)) {
    return ["light", "advisor"];
  }
  if (/(?:^|[-_/\s])neon(?:$|[-_/\s])/.test(haystack)) {
    return ["primary", "advisor"];
  }
  if (/antigravity/.test(profile.provider.toLowerCase()) && /claude/.test(haystack)) {
    return ["primary", "light"];
  }
  return ["primary"];
}

function inferDefaultEnabled(
  profile: Pick<RouterProfile, "provider">,
  blockedProviders: readonly string[],
): boolean {
  const provider = profile.provider.toLowerCase();
  if (provider === "opencode") return false;
  if (blockedProviders.some((b) => b.toLowerCase() === provider)) return false;
  return true;
}
