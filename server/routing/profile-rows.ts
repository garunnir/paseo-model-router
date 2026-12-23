// The agent profiles in priority order, each with its rule and its quota.

import { inferDefaultEnabled, inferDefaultRoles } from "../../shared/default-rules.ts";
import { hasRoles, type ProfileRule, type RouterSettings } from "../../shared/policy.ts";
import type { EffectiveProfileRow, RouterProfile } from "../../shared/route.ts";
import type { NormalizedUsageProvider } from "../../shared/usage.ts";
import type { Verdict } from "../../shared/verdict.ts";
import { matchQuotaWindows, type QuotaEvaluation } from "../usage/remaining.ts";
import { evaluateQuotaThreshold, resolveQuotaThresholds } from "./quota-floors.ts";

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
        roles: hasRoles(entry.roles) ? entry.roles : inferDefaultRoles(profile),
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

export interface EvaluatedProfile extends EffectiveProfileRow {
  quota: QuotaEvaluation;
  /** Set exactly when the verdict is `at-floor`. */
  floorReason: string | null;
}

/** Every profile once, in priority order, with the one verdict that the router and the screens go by. */
export function evaluateProfiles(
  profiles: readonly RouterProfile[],
  disabledProviders: ReadonlySet<string>,
  usage: readonly NormalizedUsageProvider[],
  settings: RouterSettings,
  nowMs?: number,
): EvaluatedProfile[] {
  const blocked = new Set(settings.blockedProviders.map((p) => p.toLowerCase()));
  return resolveEffectiveRules(profiles, settings).map(({ profile, rule }) => {
    const provider = profile.provider.toLowerCase();
    const quota = matchQuotaWindows(provider, profile.model, usage, nowMs);
    const violation = evaluateQuotaThreshold(quota, provider, profile.model, settings);
    const verdict = (): Verdict => {
      if (blocked.has(provider)) return "provider-blocked";
      if (disabledProviders.has(provider)) return "provider-disabled";
      if (!rule.enabled) return "off";
      if (quota.status !== "available") return "usage-unknown";
      return violation ? "at-floor" : "ok";
    };
    const decided = verdict();
    return {
      profile,
      rule,
      verdict: decided,
      remaining: { ...quota.remaining },
      thresholds: resolveQuotaThresholds(provider, profile.model, settings),
      quota,
      floorReason: decided === "at-floor" && violation ? violation.reason : null,
    };
  });
}
