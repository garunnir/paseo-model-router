// The choice itself: who gets the work.

import {
  DEFAULT_ROUTER_SETTINGS,
  isOrchestratorOnly,
  type ProfileRule,
  type RouterRole,
  type RouterSettings,
} from "../../shared/policy.ts";
import type { RouteDecision, RoutePick, RouterProfile, RouteSkipped } from "../../shared/route.ts";
import type { NormalizedUsageProvider } from "../../shared/usage.ts";
import { matchQuotaWindows, type QuotaEvaluation } from "../usage/remaining.ts";
import { resolveEffectiveRules } from "./profile-rows.ts";
import { modelFamily, readOnlyModeForProvider, unattendedModeForProvider } from "./provider-traits.ts";
import { evaluateQuotaThreshold, formatWindowsSummary } from "./quota-floors.ts";

export interface SelectModelsInput {
  profiles: readonly RouterProfile[];
  disabledProviders?: ReadonlySet<string> | readonly string[];
  usage: readonly NormalizedUsageProvider[];
  settings?: RouterSettings | null;
  role?: RouterRole;
  count?: number;
  callerProvider?: string | null;
  callerModel?: string | null;
  excludeProviders?: readonly string[];
  excludeModels?: readonly string[];
  unattended?: boolean;
  readOnly?: boolean;
  nowMs?: number;
}

interface EvaluatedCandidate {
  profile: RouterProfile;
  rule: ProfileRule;
  model: string | null;
  modeId: string | null;
  quota: QuotaEvaluation;
  priorityIndex: number;
  matchesRole: boolean;
  family: string;
}

export function selectModels(input: SelectModelsInput): RouteDecision {
  const settings = input.settings ?? DEFAULT_ROUTER_SETTINGS;
  const role: RouterRole = input.role ?? "primary";
  const count = Math.max(1, Math.floor(input.count ?? 1));
  const nowMs = input.nowMs ?? Date.now();

  const disabledSet = new Set(
    Array.from(input.disabledProviders ?? []).map((p) => p.toLowerCase()),
  );
  const blockedSet = new Set(settings.blockedProviders.map((p) => p.toLowerCase()));
  const excludedProviders = new Set((input.excludeProviders ?? []).map((p) => p.toLowerCase()));
  const excludedModels = new Set((input.excludeModels ?? []).map((m) => m.toLowerCase()));

  const ordered = resolveEffectiveRules(input.profiles, settings);
  const eligible: EvaluatedCandidate[] = [];
  const exhaustedPool: EvaluatedCandidate[] = [];
  const skipped: RouteSkipped[] = [];
  const warnings: string[] = [];
  let warnedStaleAgy = false;

  for (let idx = 0; idx < ordered.length; idx++) {
    const { profile, rule } = ordered[idx];
    const prov = profile.provider.toLowerCase();
    const model = profile.model;
    const quota = matchQuotaWindows(prov, model, input.usage, nowMs);

    if (quota.stale && prov === "antigravity" && !warnedStaleAgy) {
      warnedStaleAgy = true;
      warnings.push(
        "Antigravity usage cache is older than 30m (manual refresh source); consider refreshing usage.",
      );
    }

    if (!rule.enabled) {
      skipped.push({
        profileId: profile.id,
        name: profile.name,
        provider: profile.provider,
        model,
        minRemainingPct: quota.minRemainingPct,
        reason: "disabled in Model Router settings",
      });
      continue;
    }

    if (blockedSet.has(prov)) {
      skipped.push({
        profileId: profile.id,
        name: profile.name,
        provider: profile.provider,
        model,
        minRemainingPct: quota.minRemainingPct,
        reason: `provider '${profile.provider}' is blocked`,
      });
      continue;
    }

    if (disabledSet.has(prov)) {
      skipped.push({
        profileId: profile.id,
        name: profile.name,
        provider: profile.provider,
        model,
        minRemainingPct: quota.minRemainingPct,
        reason: `provider '${profile.provider}' is disabled in Paseo config`,
      });
      continue;
    }

    if (
      excludedProviders.has(prov) ||
      (model && excludedModels.has(model.toLowerCase())) ||
      excludedModels.has(`${prov}/${(model ?? "").toLowerCase()}`)
    ) {
      skipped.push({
        profileId: profile.id,
        name: profile.name,
        provider: profile.provider,
        model,
        minRemainingPct: quota.minRemainingPct,
        reason: "excluded by caller",
      });
      continue;
    }

    // Before the quota check, so that it is not the emergency fallback either.
    if (role !== "orchestrator" && isOrchestratorOnly(rule.roles)) {
      skipped.push({
        profileId: profile.id,
        name: profile.name,
        provider: profile.provider,
        model,
        minRemainingPct: quota.minRemainingPct,
        reason: "orchestrator only: the user's own chat, not handed out",
      });
      continue;
    }

    const modeId = input.readOnly
      ? readOnlyModeForProvider(profile.provider, profile.modeId)
      : input.unattended
        ? unattendedModeForProvider(profile.provider, profile.modeId)
        : profile.modeId;
    const matchesRole =
      role === "diverse" ? true : rule.roles.includes(role);

    const candidate: EvaluatedCandidate = {
      profile,
      rule,
      model,
      modeId,
      quota,
      priorityIndex: idx,
      matchesRole,
      family: modelFamily(profile.provider, model),
    };

    if (quota.status === "available" && quota.minRemainingPct !== null) {
      const violation = evaluateQuotaThreshold(quota, prov, model, settings);
      if (violation) {
        skipped.push({
          profileId: profile.id,
          name: profile.name,
          provider: profile.provider,
          model,
          minRemainingPct: quota.minRemainingPct,
          reason: violation.reason,
        });
        exhaustedPool.push(candidate);
        continue;
      }
    } else if (settings.unknownUsagePolicy === "skip") {
      skipped.push({
        profileId: profile.id,
        name: profile.name,
        provider: profile.provider,
        model,
        minRemainingPct: null,
        reason: `usage ${quota.status} (policy: skip)`,
      });
      continue;
    }

    eligible.push(candidate);
  }

  const callerProv = (input.callerProvider ?? "").toLowerCase();
  const callerModelLower = (input.callerModel ?? "").toLowerCase();
  const callerFam = callerProv ? modelFamily(callerProv, input.callerModel ?? null) : null;

  // Role-tagged profiles always precede the fallback ones. The user's chat falls back to the primary profiles first.
  const fallbackRank = (c: EvaluatedCandidate): number =>
    c.matchesRole ? 0 : role === "orchestrator" && c.rule.roles.includes("primary") ? 1 : 2;

  const sortForRole = (list: EvaluatedCandidate[]): EvaluatedCandidate[] => {
    const copy = [...list];
    copy.sort((a, b) => {
      const rank = fallbackRank(a) - fallbackRank(b);
      if (rank !== 0) return rank;

      if (role === "advisor" && callerFam) {
        const aDiffFam = a.family !== callerFam ? 0 : 1;
        const bDiffFam = b.family !== callerFam ? 0 : 1;
        if (aDiffFam !== bDiffFam) return aDiffFam - bDiffFam;

        const aDiffProv = a.profile.provider.toLowerCase() !== callerProv ? 0 : 1;
        const bDiffProv = b.profile.provider.toLowerCase() !== callerProv ? 0 : 1;
        if (aDiffProv !== bDiffProv) return aDiffProv - bDiffProv;

        if (callerModelLower) {
          const aDiffModel = (a.model ?? "").toLowerCase() !== callerModelLower ? 0 : 1;
          const bDiffModel = (b.model ?? "").toLowerCase() !== callerModelLower ? 0 : 1;
          if (aDiffModel !== bDiffModel) return aDiffModel - bDiffModel;
        }
      }

      return a.priorityIndex - b.priorityIndex;
    });
    return copy;
  };

  const picks: RoutePick[] = [];
  const usedKeys = new Set<string>();
  const usedFamilies = new Set<string>();

  const toPick = (c: EvaluatedCandidate, emergencyFallback: boolean): RoutePick => {
    const quotaText =
      c.quota.minRemainingPct !== null
        ? `min ${c.quota.minRemainingPct}% (${formatWindowsSummary(c.quota)})`
        : `usage ${c.quota.status}`;
    const roleNote = !c.matchesRole ? `, fallback outside '${role}' role` : "";
    const emergNote = emergencyFallback ? " [emergency fallback: all candidates <= threshold]" : "";
    return {
      profileId: c.profile.id,
      name: c.profile.name,
      provider: c.profile.provider,
      model: c.model,
      modeId: c.modeId,
      thinkingOptionId: c.profile.thinkingOptionId,
      ...(c.profile.options ? { options: c.profile.options } : {}),
      minRemainingPct: c.quota.minRemainingPct,
      remaining: { ...c.quota.remaining },
      matchedWindows: c.quota.windows,
      reason: `priority #${c.priorityIndex + 1} (${quotaText}${roleNote})${emergNote}`,
      outsideRole: !c.matchesRole,
      emergencyFallback,
    };
  };

  const sortedEligible = sortForRole(eligible);

  if (role === "diverse" && count > 1) {
    // Pass 1: maximize model family diversity first.
    for (const c of sortedEligible) {
      if (picks.length >= count) break;
      const key = `${c.profile.provider.toLowerCase()}/${(c.model ?? "").toLowerCase()}`;
      if (usedKeys.has(key) || usedFamilies.has(c.family)) continue;
      usedKeys.add(key);
      usedFamilies.add(c.family);
      picks.push(toPick(c, false));
    }
    // Pass 2: fill remaining requested slots with distinct provider/model pairs.
    for (const c of sortedEligible) {
      if (picks.length >= count) break;
      const key = `${c.profile.provider.toLowerCase()}/${(c.model ?? "").toLowerCase()}`;
      if (usedKeys.has(key)) continue;
      usedKeys.add(key);
      picks.push(toPick(c, false));
    }
  } else {
    for (const c of sortedEligible) {
      if (picks.length >= count) break;
      const key = `${c.profile.provider.toLowerCase()}/${(c.model ?? "").toLowerCase()}`;
      if (usedKeys.has(key)) continue;
      usedKeys.add(key);
      picks.push(toPick(c, false));
    }
  }

  // Emergency fallback if zero eligible candidates exist because every non-blocked candidate was <= threshold.
  if (picks.length === 0 && exhaustedPool.length > 0) {
    const byRemaining = [...exhaustedPool].sort((a, b) => {
      if (a.matchesRole !== b.matchesRole) return a.matchesRole ? -1 : 1;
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

  if (input.readOnly && picks.length > 0) {
    const nonPlan = picks.filter((p) => p.modeId !== "plan");
    if (nonPlan.length > 0) {
      const providers = Array.from(new Set(nonPlan.map((p) => p.provider))).join(", ");
      warnings.push(
        `Read-only requested: ${providers} has no read-only modeId; enforce STRICTLY READ-ONLY in prompt and verify git status --porcelain afterward.`,
      );
    }
  }

  if (picks.length === 0) {
    warnings.push("No eligible model profiles available under current Model Router policy.");
  }

  return { role, picks, skipped, warnings };
}
