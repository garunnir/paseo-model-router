// The agent profiles in the priority order of a category, each with its rule there and its quota.

import { defaultRule } from "../../shared/default-rules.ts";
import { CATEGORIES, type Category, type ProfileRule, type RouterSettings } from "../../shared/policy.ts";
import type { EffectiveProfileRow, RouterProfile } from "../../shared/route.ts";
import type { NormalizedUsageProvider } from "../../shared/usage.ts";
import { isUsable, type Verdict } from "../../shared/verdict.ts";
import { matchQuotaWindows, type QuotaEvaluation } from "../usage/remaining.ts";
import { evaluateQuotaThreshold, resolveQuotaThresholds } from "./quota-floors.ts";

export function resolveEffectiveRules(
  category: Category,
  profiles: readonly RouterProfile[],
  settings: RouterSettings,
): Array<{ profile: RouterProfile; rule: ProfileRule }> {
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const ordered: Array<{ profile: RouterProfile; rule: ProfileRule }> = [];

  for (const entry of settings.entries[category]) {
    const profile = byId.get(entry.profileId);
    if (!profile || seen.has(profile.id)) continue;
    seen.add(profile.id);
    ordered.push({
      profile,
      rule: {
        profileId: profile.id,
        enabled: entry.enabled,
        roles: entry.roles.length > 0 ? entry.roles : defaultRule(profile, category, settings.blockedProviders).roles,
      },
    });
  }

  for (const profile of profiles) {
    if (seen.has(profile.id)) continue;
    seen.add(profile.id);
    ordered.push({ profile, rule: defaultRule(profile, category, settings.blockedProviders) });
  }

  return ordered;
}

export interface EvaluatedProfile extends EffectiveProfileRow {
  quota: QuotaEvaluation;
  /** Set exactly when the verdict is `at-floor`. */
  floorReason: string | null;
}

/** Every profile once, in the category's order, with the one verdict there that the router and the screens go by. */
export function evaluateProfiles(
  category: Category,
  profiles: readonly RouterProfile[],
  disabledProviders: ReadonlySet<string>,
  usage: readonly NormalizedUsageProvider[],
  settings: RouterSettings,
  nowMs?: number,
): EvaluatedProfile[] {
  const blocked = new Set(settings.blockedProviders.map((p) => p.toLowerCase()));
  return resolveEffectiveRules(category, profiles, settings).map(({ profile, rule }) => {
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

export type RowsByCategory = Record<Category, EvaluatedProfile[]>;

export const evaluateAllCategories = (...args: DropFirst<Parameters<typeof evaluateProfiles>>): RowsByCategory =>
  Object.fromEntries(CATEGORIES.map((category) => [category, evaluateProfiles(category, ...args)])) as RowsByCategory;
type DropFirst<T extends unknown[]> = T extends [unknown, ...infer Rest] ? Rest : never;

/** Each profile once, in development order, for work the user hands out in person: a switch that is on anywhere counts. */
export const rowsForAnyWork = (rows: RowsByCategory): EvaluatedProfile[] =>
  rows.dev.map((dev) => {
    const own = CATEGORIES.flatMap((category) => rows[category].filter((row) => row.profile.id === dev.profile.id));
    return own.find(isUsable) ?? dev;
  });
