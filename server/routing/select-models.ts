// The choice itself: who gets the work.

import {
  isOrchestratorOnly,
  type RouterRole,
  type RouterSettings,
} from "../../shared/policy.ts";
import type { RouteDecision, RoutePick, RouterProfile, RouteSkipped } from "../../shared/route.ts";
import type { NormalizedUsageProvider } from "../../shared/usage.ts";
import { evaluateProfiles, type EvaluatedProfile } from "./profile-rows.ts";
import { modelFamily, readOnlyModeForProvider, unattendedModeForProvider } from "./provider-traits.ts";
import { formatWindowsSummary } from "./quota-floors.ts";

export interface SelectModelsInput {
  profiles: readonly RouterProfile[];
  disabledProviders?: ReadonlySet<string> | readonly string[];
  usage: readonly NormalizedUsageProvider[];
  settings: RouterSettings;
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

interface Candidate extends EvaluatedProfile {
  modeId: string | null;
  priorityIndex: number;
  matchesRole: boolean;
  family: string;
}

export function selectModels(input: SelectModelsInput): RouteDecision {
  const { settings } = input;
  const role: RouterRole = input.role ?? "primary";
  const count = Math.max(1, Math.floor(input.count ?? 1));

  const disabled = new Set(Array.from(input.disabledProviders ?? []).map((p) => p.toLowerCase()));
  const excludedProviders = new Set((input.excludeProviders ?? []).map((p) => p.toLowerCase()));
  const excludedModels = new Set((input.excludeModels ?? []).map((m) => m.toLowerCase()));

  const rows = evaluateProfiles(input.profiles, disabled, input.usage, settings, input.nowMs);
  const eligible: Candidate[] = [];
  const exhaustedPool: Candidate[] = [];
  const skipped: RouteSkipped[] = [];
  const warnings: string[] = [];
  if (rows.some((row) => row.quota.stale && row.profile.provider.toLowerCase() === "antigravity")) {
    warnings.push("Antigravity usage cache is older than 30m (manual refresh source); consider refreshing usage.");
  }

  const refusal = ({ profile, rule, verdict, quota, floorReason }: EvaluatedProfile): string | null => {
    const provider = profile.provider.toLowerCase();
    const model = (profile.model ?? "").toLowerCase();
    if (verdict === "provider-blocked") return `provider '${profile.provider}' is blocked`;
    if (verdict === "provider-disabled") return `provider '${profile.provider}' is disabled in Paseo config`;
    if (verdict === "off") return "disabled in Model Router settings";
    if (excludedProviders.has(provider) || (model && excludedModels.has(model)) || excludedModels.has(`${provider}/${model}`)) {
      return "excluded by caller";
    }
    // Before the quota, so that it is not the emergency fallback either.
    if (role !== "orchestrator" && isOrchestratorOnly(rule.roles)) return "orchestrator only: the user's own chat, not handed out";
    if (verdict === "usage-unknown") return settings.unknownUsagePolicy === "skip" ? `usage ${quota.status} (policy: skip)` : null;
    return floorReason;
  };

  rows.forEach((row, priorityIndex) => {
    const { profile, rule, quota } = row;
    const reason = refusal(row);
    const candidate: Candidate = {
      ...row,
      modeId: input.readOnly
        ? readOnlyModeForProvider(profile.provider, profile.modeId)
        : input.unattended
          ? unattendedModeForProvider(profile.provider, profile.modeId)
          : profile.modeId,
      priorityIndex,
      matchesRole: role === "diverse" || rule.roles.includes(role),
      family: modelFamily(profile.provider, profile.model),
    };
    if (reason === null) return void eligible.push(candidate);
    skipped.push({
      profileId: profile.id,
      name: profile.name,
      provider: profile.provider,
      model: profile.model,
      minRemainingPct: quota.minRemainingPct,
      reason,
    });
    // Only the floor stands in the way: these are the emergency fallback.
    if (reason === row.floorReason) exhaustedPool.push(candidate);
  });

  const callerProv = (input.callerProvider ?? "").toLowerCase();
  const callerModelLower = (input.callerModel ?? "").toLowerCase();
  const callerFam = callerProv ? modelFamily(callerProv, input.callerModel ?? null) : null;

  // Role-tagged profiles always precede the fallback ones. The user's chat falls back to the primary profiles first.
  const fallbackRank = (c: Candidate): number =>
    c.matchesRole ? 0 : role === "orchestrator" && c.rule.roles.includes("primary") ? 1 : 2;

  const sortForRole = (list: Candidate[]): Candidate[] => {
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
          const aDiffModel = (a.profile.model ?? "").toLowerCase() !== callerModelLower ? 0 : 1;
          const bDiffModel = (b.profile.model ?? "").toLowerCase() !== callerModelLower ? 0 : 1;
          if (aDiffModel !== bDiffModel) return aDiffModel - bDiffModel;
        }
      }

      return a.priorityIndex - b.priorityIndex;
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
    const roleNote = !c.matchesRole ? `, fallback outside '${role}' role` : "";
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
      const key = keyOf(c);
      if (usedKeys.has(key) || usedFamilies.has(c.family)) continue;
      usedKeys.add(key);
      usedFamilies.add(c.family);
      picks.push(toPick(c, false));
    }
    // Pass 2: fill remaining requested slots with distinct provider/model pairs.
    for (const c of sortedEligible) {
      if (picks.length >= count) break;
      const key = keyOf(c);
      if (usedKeys.has(key)) continue;
      usedKeys.add(key);
      picks.push(toPick(c, false));
    }
  } else {
    for (const c of sortedEligible) {
      if (picks.length >= count) break;
      const key = keyOf(c);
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
