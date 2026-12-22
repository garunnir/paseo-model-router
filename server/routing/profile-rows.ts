// The agent profiles in priority order, each with its rule and its quota.

import { inferDefaultEnabled, inferDefaultRoles } from "../../shared/default-rules.ts";
import type { ProfileRule, RouterSettings } from "../../shared/policy.ts";
import type { EffectiveProfileRow, RouterProfile } from "../../shared/route.ts";
import type { NormalizedUsageProvider } from "../../shared/usage.ts";
import { matchQuotaWindows } from "../usage/remaining.ts";
import { resolveQuotaThresholds } from "./quota-floors.ts";

export function resolveEffectiveRules(
  profiles: readonly RouterProfile[],
  settings: RouterSettings,
): Array<{ profile: RouterProfile; rule: ProfileRule }> {
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const ordered: Array<{ profile: RouterProfile; rule: ProfileRule }> = [];

  for (const entry of settings.entries) {
    const profile = byId.get(entry.profileId);
    if (!profile || seen.has(profile.id)) continue;
    seen.add(profile.id);
    ordered.push({
      profile,
      rule: {
        profileId: profile.id,
        enabled: entry.enabled,
        roles: entry.roles.length > 0 ? [...entry.roles] : inferDefaultRoles(profile),
      },
    });
  }

  for (const profile of profiles) {
    if (seen.has(profile.id)) continue;
    seen.add(profile.id);
    ordered.push({
      profile,
      rule: {
        profileId: profile.id,
        enabled: inferDefaultEnabled(profile, settings.blockedProviders),
        roles: inferDefaultRoles(profile),
      },
    });
  }

  return ordered;
}

export function buildEffectiveRows(
  profiles: readonly RouterProfile[],
  disabledProviders: ReadonlySet<string>,
  usage: readonly NormalizedUsageProvider[],
  settings: RouterSettings,
  nowMs?: number,
): EffectiveProfileRow[] {
  const blockedSet = new Set(settings.blockedProviders.map((p) => p.toLowerCase()));
  return resolveEffectiveRules(profiles, settings).map(({ profile, rule }) => {
    const prov = profile.provider.toLowerCase();
    const quota = matchQuotaWindows(prov, profile.model, usage, nowMs);
    return {
      profile,
      rule,
      providerDisabledInConfig: disabledProviders.has(prov),
      providerBlocked: blockedSet.has(prov),
      quotaStatus: quota.status,
      remaining: { ...quota.remaining },
      thresholds: resolveQuotaThresholds(prov, profile.model, settings),
    };
  });
}
