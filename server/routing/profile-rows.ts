// The agent profiles in the priority order of a category, each with its rule there and its quota.

import { defaultRule } from "../../shared/default-rules.ts";
import { CATEGORIES, type Category, type ProfileRule, type RouterSettings } from "../../shared/policy.ts";
import type { EffectiveProfileRow, RouterProfile } from "../../shared/route.ts";
import { scheduleState } from "../../shared/schedule.ts";
import type { NormalizedUsageProvider } from "../../shared/usage.ts";
import { type ChatModel, isUsable, type Unusable, unusable, type Verdict } from "../../shared/verdict.ts";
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
    if (!profile) continue;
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

/** Why nothing may run on a provider, whatever the profile and the category. */
function providerVerdict(provider: string, disabledProviders: ReadonlySet<string>, settings: RouterSettings): Unusable | null {
  const id = provider.toLowerCase();
  if (settings.blockedProviders.some((blocked) => blocked.toLowerCase() === id)) return "provider-blocked";
  return disabledProviders.has(id) ? "provider-disabled" : null;
}

/** Every profile once, in the category's order, with the one verdict there that the router and the screens go by, and whether it rests. */
export function evaluateProfiles(
  category: Category,
  profiles: readonly RouterProfile[],
  disabledProviders: ReadonlySet<string>,
  usage: readonly NormalizedUsageProvider[],
  settings: RouterSettings,
  nowMs: number = Date.now(),
): EvaluatedProfile[] {
  return resolveEffectiveRules(category, profiles, settings).map(({ profile, rule }) => {
    const provider = profile.provider.toLowerCase();
    const quota = matchQuotaWindows(provider, profile.model, usage, nowMs);
    const violation = evaluateQuotaThreshold(quota, provider, profile.model, settings);
    const verdict = (): Verdict => {
      const ofProvider = providerVerdict(provider, disabledProviders, settings);
      if (ofProvider) return ofProvider;
      if (!rule.enabled) return "off";
      if (quota.status !== "available") return "usage-unknown";
      return violation ? "at-floor" : "ok";
    };
    const decided = verdict();
    const schedule = settings.schedules?.[profile.id];
    return {
      profile,
      rule,
      verdict: decided,
      schedule: schedule ? scheduleState(schedule, nowMs) : null,
      remaining: { ...quota.remaining },
      windows: quota.limiting,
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

/** Why a chat may not go on with its model, one that no profile runs included. The usage has no say in it. */
export const unusableModel = (
  model: ChatModel,
  profiles: readonly RouterProfile[],
  disabledProviders: ReadonlySet<string>,
  settings: RouterSettings,
): Unusable | null =>
  providerVerdict(model.provider, disabledProviders, settings) ??
  unusable(Object.values(evaluateAllCategories(profiles, disabledProviders, [], settings)).flat(), model);

/** Each profile once, in development order, for work the user hands out in person: a switch that is on anywhere counts. */
export const rowsForAnyWork = (rows: RowsByCategory): EvaluatedProfile[] =>
  rows.dev.map((dev) => {
    const own = CATEGORIES.flatMap((category) => rows[category].filter((row) => row.profile.id === dev.profile.id));
    return own.find(isUsable) ?? dev;
  });
