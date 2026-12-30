// The choice itself: who gets the work.

import { CATEGORIES, type Category, type DelegateRole, type RouterSettings } from "../../shared/policy.ts";
import type { RouteDecision, RoutePick, RouterProfile, RouteSkipped } from "../../shared/route.ts";
import { quotaPoolKey } from "../../shared/quota-pools.ts";
import type { NormalizedUsageProvider } from "../../shared/usage.ts";
import { evaluateAllCategories, type EvaluatedProfile } from "./profile-rows.ts";
import { modelFamily, readOnlyModeForProvider, unattendedModeForProvider } from "./provider-traits.ts";
import { formatWindowsSummary } from "./quota-floors.ts";

export interface SelectModelsInput {
  profiles: readonly RouterProfile[];
  disabledProviders?: ReadonlySet<string> | readonly string[];
  usage: readonly NormalizedUsageProvider[];
  settings: RouterSettings;
  /** Default "dev". */
  category?: Category;
  role?: DelegateRole;
  /** The user named who does it: being on in another category will do, except that `orche` alone stays the user's chat. */
  named?: boolean;
  count?: number;
  callerProvider?: string | null;
  callerModel?: string | null;
  /** Role advisor only: who made the work to review. The advisor then differs from them, not from the caller. A bare model has provider "". */
  author?: { provider: string; model: string };
  excludeProviders?: readonly string[];
  excludeModels?: readonly string[];
  unattended?: boolean;
  /** Role reader is read-only without it. */
  readOnly?: boolean;
  /** The mobilized quota pool: its models that may work go before the priority order, never before category, role or review. */
  urgentPool?: string | null;
  /** The asker judges the quota itself: neither a floor nor an unknown usage refuses anybody. The order stays the same. */
  ignoreQuota?: boolean;
  nowMs?: number;
}

interface Candidate extends EvaluatedProfile {
  modeId: string | null;
  /** 0 = answers from the category asked for. */
  categoryRank: number;
  /** Within the category it answers from. */
  priorityIndex: number;
  /** The category first, then the role within it; 0 = has the role asked for. */
  roleRank: number;
  /** Of the mobilized pool, and with quota known to be left. */
  urgent: boolean;
  family: string;
}

/** The categories whose profiles may answer, best first. Only the user's own chat goes on elsewhere: it must not stop. */
function openCategories(category: Category, named: boolean): Category[] {
  if (named) return [category, ...CATEGORIES.filter((c) => c !== category && (c !== "orche" || category === "orche"))];
  return category === "orche" ? ["orche", "dev"] : [category];
}

export function selectModels(input: SelectModelsInput): RouteDecision {
  const { settings } = input;
  const category = input.category ?? "dev";
  const role = input.role ?? "primary";
  const readOnly = role === "reader" || (input.readOnly ?? false);
  const open = openCategories(category, input.named ?? false);
  const count = Math.max(1, Math.floor(input.count ?? 1));

  const disabled = new Set(Array.from(input.disabledProviders ?? []).map((p) => p.toLowerCase()));
  const excludedProviders = new Set((input.excludeProviders ?? []).map((p) => p.toLowerCase()));
  const excludedModels = new Set((input.excludeModels ?? []).map((m) => m.toLowerCase()));

  const lists = evaluateAllCategories(input.profiles, disabled, input.usage, settings, input.nowMs);
  const placeIn = (c: Category, profileId: string) => {
    const index = lists[c].findIndex((row) => row.profile.id === profileId);
    return { index, row: lists[c][index] };
  };
  // Each profile answers from the first open category it is switched on in.
  const rows = lists[category].map(({ profile }) => {
    const places = open.map((c, at) => ({ at, ...placeIn(c, profile.id) }));
    return places.find(({ row }) => row.verdict !== "off") ?? places[0];
  });
  const eligible: Candidate[] = [];
  const exhaustedPool: Candidate[] = [];
  const skipped: RouteSkipped[] = [];
  const warnings: string[] = [];
  if (rows.some(({ row }) => row.quota.stale && row.profile.provider.toLowerCase() === "antigravity")) {
    warnings.push("Antigravity usage cache is older than 30m (manual refresh source); consider refreshing usage.");
  }

  const refusal = ({ profile, verdict, quota, floorReason }: EvaluatedProfile): string | null => {
    const provider = profile.provider.toLowerCase();
    const model = (profile.model ?? "").toLowerCase();
    if (verdict === "provider-blocked") return `provider '${profile.provider}' is blocked`;
    if (verdict === "provider-disabled") return `provider '${profile.provider}' is disabled in Paseo config`;
    // Before the quota, so that it is not the emergency fallback either.
    if (verdict === "off") {
      const elsewhere = CATEGORIES.filter((c) => placeIn(c, profile.id).row.verdict !== "off");
      return elsewhere.length > 0 ? `not for ${category} work (only ${elsewhere.join(", ")})` : "disabled in Model Router settings";
    }
    if (excludedProviders.has(provider) || (model && excludedModels.has(model)) || excludedModels.has(`${provider}/${model}`)) {
      return "excluded by caller";
    }
    if (input.ignoreQuota) return null;
    if (verdict === "usage-unknown") return settings.unknownUsagePolicy === "skip" ? `usage ${quota.status} (policy: skip)` : null;
    return floorReason;
  };

  rows.forEach(({ row, at, index }) => {
    const { profile, rule } = row;
    const reason = refusal(row);
    const candidate: Candidate = {
      ...row,
      modeId: readOnly
        ? readOnlyModeForProvider(profile.provider, profile.modeId, input.unattended ?? false)
        : input.unattended
          ? unattendedModeForProvider(profile.provider, profile.modeId)
          : profile.modeId,
      categoryRank: at,
      priorityIndex: index,
      roleRank: at * 2 + (role === "diverse" || rule.roles.includes(role) ? 0 : 1),
      urgent: row.verdict === "ok" && !!input.urgentPool && quotaPoolKey(profile.provider, profile.model) === input.urgentPool,
      family: modelFamily(profile.provider, profile.model),
    };
    if (reason === null) return void eligible.push(candidate);
    skipped.push({ profileId: profile.id, name: profile.name, reason });
    // Only the floor stands in the way: these are the emergency fallback.
    if (reason === row.floorReason) exhaustedPool.push(candidate);
  });

  const author = role === "advisor" ? input.author : undefined;
  // Whom an advisor is to differ from.
  const otherProv = (author ? author.provider : (input.callerProvider ?? "")).toLowerCase();
  const otherModel = (author ? author.model : (input.callerModel ?? "")).toLowerCase();
  const otherFam = author || otherProv ? modelFamily(otherProv, otherModel) : null;

  const sortForRole = (list: Candidate[]): Candidate[] => {
    const copy = [...list];
    copy.sort((a, b) => {
      const aDiffFam = a.family !== otherFam ? 0 : 1;
      const bDiffFam = b.family !== otherFam ? 0 : 1;
      // For a review another family counts more than the role, though not more than the category.
      const review = author ? a.categoryRank - b.categoryRank || aDiffFam - bDiffFam : 0;
      if (review !== 0) return review;

      const rank = a.roleRank - b.roleRank;
      if (rank !== 0) return rank;

      if (role === "advisor" && otherFam) {
        if (aDiffFam !== bDiffFam) return aDiffFam - bDiffFam;

        const aDiffProv = a.profile.provider.toLowerCase() !== otherProv ? 0 : 1;
        const bDiffProv = b.profile.provider.toLowerCase() !== otherProv ? 0 : 1;
        if (aDiffProv !== bDiffProv) return aDiffProv - bDiffProv;

        if (otherModel) {
          const aDiffModel = (a.profile.model ?? "").toLowerCase() !== otherModel ? 0 : 1;
          const bDiffModel = (b.profile.model ?? "").toLowerCase() !== otherModel ? 0 : 1;
          if (aDiffModel !== bDiffModel) return aDiffModel - bDiffModel;
        }
      }

      return Number(b.urgent) - Number(a.urgent) || a.priorityIndex - b.priorityIndex;
    });
    return copy;
  };

  const keyOf = ({ profile }: Candidate) => `${profile.provider}/${profile.model ?? ""}`.toLowerCase();
  const picks: RoutePick[] = [];
  const usedKeys = new Set<string>();
  const usedFamilies = new Set<string>();

  const toPick = (c: Candidate, emergencyFallback: boolean): RoutePick => {
    const quotaText =
      c.quota.minRemainingPct !== null
        ? `min ${c.quota.minRemainingPct}% (${formatWindowsSummary(c.quota)})`
        : `usage ${c.quota.status}`;
    const roleNote = c.roleRank > 0 ? `, fallback outside ${category}/${role}` : "";
    const urgentNote = c.urgent ? ", first while its quota pool is mobilized by the user" : "";
    const emergNote = emergencyFallback ? " [emergency fallback: all candidates <= threshold]" : "";
    return {
      profileId: c.profile.id,
      name: c.profile.name,
      provider: c.profile.provider,
      model: c.profile.model,
      modeId: c.modeId,
      thinkingOptionId: c.profile.thinkingOptionId,
      ...(c.profile.options ? { options: c.profile.options } : {}),
      minRemainingPct: c.quota.minRemainingPct,
      remaining: { ...c.quota.remaining },
      matchedWindows: c.quota.windows,
      reason: `${quotaText}${roleNote}${urgentNote}${emergNote}`,
      outsideRole: c.roleRank > 0,
      emergencyFallback,
    };
  };

  const sortedEligible = sortForRole(eligible);

  // Category by category, best first. `diverse` takes one of each model family before the rest of a category.
  const passes = role === "diverse" && count > 1 ? [true, false] : [false];
  for (const rank of new Set(sortedEligible.map((c) => c.categoryRank))) {
    for (const newFamiliesOnly of passes) {
      for (const c of sortedEligible) {
        if (picks.length >= count) break;
        const key = keyOf(c);
        if (c.categoryRank !== rank || usedKeys.has(key) || (newFamiliesOnly && usedFamilies.has(c.family))) continue;
        usedKeys.add(key);
        usedFamilies.add(c.family);
        picks.push(toPick(c, false));
      }
    }
  }

  // Emergency fallback if zero eligible candidates exist because every non-blocked candidate was <= threshold.
  if (picks.length === 0 && exhaustedPool.length > 0) {
    const byRemaining = [...exhaustedPool].sort((a, b) => {
      // The role, then the category; past it only what is left counts.
      const rank = Math.min(a.roleRank, 2) - Math.min(b.roleRank, 2);
      if (rank !== 0) return rank;
      const aRem = a.quota.minRemainingPct ?? -1;
      const bRem = b.quota.minRemainingPct ?? -1;
      if (aRem !== bRem) return bRem - aRem;
      return a.priorityIndex - b.priorityIndex;
    });
    const best = byRemaining[0];
    picks.push(toPick(best, true));
    warnings.push(
      `All enabled candidates were at or below their 5h/weekly quota floors; returned highest-remaining non-blocked candidate (${best.profile.name}).`,
    );
  }

  const related = author ? picks.filter((p) => modelFamily(p.provider, p.model) === otherFam) : [];
  if (related.length > 0) {
    // The reason is true only when no pick is of another family: one of another family would have come first.
    const why =
      related.length < picks.length
        ? ""
        : input.named
          ? ", because the pick was restricted to a named employee"
          : `, because no profile of another model family is available in '${category}' for this call`;
    const names = related.map((p) => p.name).join(", ");
    warnings.push(`Not an independent review: ${names} ${related.length > 1 ? "are" : "is"} of the model family that made the work${why}. Tell the user.`);
  }

  if (readOnly && picks.length > 0) {
    const nonPlan = picks.filter((p) => p.modeId !== "plan");
    if (nonPlan.length > 0) {
      const providers = Array.from(new Set(nonPlan.map((p) => p.provider))).join(", ");
      warnings.push(
        `Read-only requested: ${providers} got no read-only modeId; enforce STRICTLY READ-ONLY in prompt and verify git status --porcelain afterward.`,
      );
    }
  }

  if (picks.length === 0) {
    // The switch alone: a blocked provider is a reason only for a profile that would have been asked.
    const inCategory = new Set(open.flatMap((c) => lists[c].filter((row) => row.rule.enabled).map((row) => row.profile.id)));
    const reasons = skipped.filter((s) => inCategory.has(s.profileId)).map((s) => `${s.name}: ${s.reason}`);
    warnings.push(
      reasons.length > 0
        ? `Nobody is available for ${category} work. ${reasons.join("; ")}.`
        : `No agent profile is switched on for '${category}'. The user does that in Settings → Plugins → Model Router.`,
    );
  }

  return { category, role, picks, skipped, warnings, readOnly };
}
