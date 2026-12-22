import {
  DEFAULT_ROUTER_SETTINGS,
  inferDefaultEnabled,
  inferDefaultRoles,
  isOrchestratorOnly,
  listQuotaPools,
  quotaPoolKey,
  type EffectiveProfileRow,
  type NormalizedUsageProvider,
  type ProfileRule,
  type QuotaRemaining,
  type QuotaThresholds,
  type QuotaWindowKind,
  type RouteDecision,
  type RoutePick,
  type RouteSkipped,
  type RouterProfile,
  type RouterRole,
  type RouterSettings,
} from "../shared/types.ts";
import { matchQuotaPool, matchQuotaWindows, type QuotaEvaluation } from "./usage-matcher.ts";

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

export function readOnlyModeForProvider(provider: string, fallback: string | null): string | null {
  switch (provider.toLowerCase()) {
    case "claude":
      return "plan";
    default:
      return fallback;
  }
}

export function unattendedModeForProvider(provider: string, fallback: string | null): string | null {
  switch (provider.toLowerCase()) {
    case "claude":
      return "auto";
    case "antigravity":
      return "full-access";
    case "opencode":
      return "build";
    case "codex":
      return "full-access";
    default:
      return fallback;
  }
}

export function modelFamily(provider: string, model: string | null): string {
  const hay = `${provider}/${model ?? ""}`.toLowerCase();
  if (hay.includes("claude") || hay.includes("opus") || hay.includes("sonnet") || hay.includes("fable") || hay.includes("haiku")) {
    return "claude";
  }
  if (hay.includes("gemini") || hay.includes("neon") || hay.includes("carbon")) {
    return "gemini";
  }
  if (hay.includes("gpt") || hay.includes("codex") || hay.includes("luna")) {
    return "openai";
  }
  return provider.toLowerCase();
}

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

/** Effective floors for one pool: pool override per kind, else the global default. */
export function resolveQuotaThresholds(
  provider: string,
  model: string | null | undefined,
  settings: RouterSettings,
): QuotaThresholds {
  const map = settings.quotaThresholdsByPool ?? {};
  const poolKey = quotaPoolKey(provider, model);
  const provKey = provider.toLowerCase();
  const overrides = [map[poolKey], provKey !== poolKey ? map[provKey] : undefined];
  const pick = (kind: QuotaWindowKind): number => {
    for (const o of overrides) {
      const v = o?.[kind];
      if (typeof v === "number" && Number.isFinite(v)) return v;
    }
    return settings.quotaThresholds[kind];
  };
  return { fiveHour: pick("fiveHour"), weekly: pick("weekly") };
}

export const QUOTA_KIND_TEXT: Record<QuotaWindowKind, string> = { fiveHour: "5h", weekly: "weekly" };

export function formatQuotaViolation(
  kinds: readonly QuotaWindowKind[],
  thresholds: QuotaThresholds,
): string {
  return kinds.map((k) => `${QUOTA_KIND_TEXT[k]} quota <= ${thresholds[k]}%`).join(" + ");
}

export interface QuotaThresholdViolation {
  /** Violated kinds, weekly first (it blocks for days, 5h for hours). */
  kinds: QuotaWindowKind[];
  thresholds: QuotaThresholds;
  /** Short summary without window values, e.g. "weekly quota <= 20% + 5h quota <= 3%". */
  summary: string;
  reason: string;
}

export function evaluateQuotaThreshold(
  quota: QuotaEvaluation,
  provider: string,
  model: string | null | undefined,
  settings: RouterSettings,
): QuotaThresholdViolation | null {
  if (quota.status !== "available") return null;
  const thresholds = resolveQuotaThresholds(provider, model, settings);
  const kinds = (["weekly", "fiveHour"] as const).filter((kind) => {
    const actual = quota.remaining[kind];
    return actual !== null && actual <= thresholds[kind];
  });
  if (kinds.length === 0) return null;
  const summary = formatQuotaViolation(kinds, thresholds);
  return {
    kinds,
    thresholds,
    summary,
    reason: `${summary} (${formatWindowsSummary(quota)})`,
  };
}

export function computePoolRemaining(
  knownProviders: readonly string[],
  usage: readonly NormalizedUsageProvider[],
  settings: RouterSettings,
  nowMs?: number,
): Record<string, QuotaRemaining> {
  const result: Record<string, QuotaRemaining> = {};
  for (const pool of listQuotaPools(knownProviders, settings.quotaThresholdsByPool)) {
    const quota = matchQuotaPool(pool.key, usage, nowMs);
    result[pool.key] =
      quota.status === "available" ? { ...quota.remaining } : { fiveHour: null, weekly: null };
  }
  return result;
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

function effectiveModelForRole(
  profile: RouterProfile,
  role: RouterRole,
  settings: RouterSettings,
): string | null {
  if (
    role === "light" &&
    settings.lightDowngradeAgyClaudeToSonnet &&
    profile.provider.toLowerCase() === "antigravity" &&
    profile.model &&
    /claude-opus/i.test(profile.model)
  ) {
    return "claude-sonnet-5-5";
  }
  return profile.model;
}

function formatWindowsSummary(quota: QuotaEvaluation): string {
  if (quota.windows.length === 0) return quota.status;
  return quota.windows.map((w) => `${w.id}=${w.remainingPct}%`).join(", ");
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
    const model = effectiveModelForRole(profile, role, settings);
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

export interface PlanRerouteInput {
  profiles: readonly RouterProfile[];
  disabledProviders?: ReadonlySet<string> | readonly string[];
  usage: readonly NormalizedUsageProvider[];
  settings: RouterSettings;
  provider: string;
  model: string | null | undefined;
  /** True for mid-session handover (must leave the exhausted quota pool). */
  requireOtherPool: boolean;
  /** True when the caller requires an explicit model ID (e.g. Paseo SDK `provider/model`). */
  requireModel?: boolean;
  readOnly?: boolean;
  /** "orchestrator" when the session being moved is the user's own chat. Default "primary". */
  role?: "primary" | "orchestrator";
  nowMs?: number;
}

export type ReroutePlan =
  | { kind: "ok" }
  | { kind: "no-target"; violation: QuotaThresholdViolation }
  | { kind: "move"; target: RoutePick; violation: QuotaThresholdViolation };

/** Pure reroute decision shared by `agent.create.before` auto-fallback and `agent.turn.after` handover. */
export function planReroute(input: PlanRerouteInput): ReroutePlan {
  const reqProvider = input.provider.toLowerCase();
  const reqModel = input.model ?? null;
  const quota = matchQuotaWindows(reqProvider, reqModel, input.usage, input.nowMs);
  const violation = evaluateQuotaThreshold(quota, reqProvider, reqModel, input.settings);
  if (!violation) return { kind: "ok" };

  const decision = selectModels({
    profiles: input.profiles,
    disabledProviders: input.disabledProviders,
    usage: input.usage,
    settings: input.settings,
    role: input.role ?? "primary",
    // Every candidate: the conditions below may turn down any number of the first ones.
    count: input.profiles.length,
    callerProvider: input.provider,
    callerModel: reqModel,
    readOnly: input.readOnly,
    nowMs: input.nowMs,
  });

  const currentPool = quotaPoolKey(reqProvider, reqModel);
  const target = decision.picks.find((p) => {
    if (p.emergencyFallback) return false;
    if (input.requireModel && !p.model) return false;
    // Never silently escalate a read-only (`plan`) session into a writable mode on automatic reroute.
    if (input.readOnly && p.modeId !== "plan") return false;
    if (input.requireOtherPool) {
      return quotaPoolKey(p.provider, p.model) !== currentPool;
    }
    const sameTarget =
      p.provider.toLowerCase() === reqProvider && (p.model ?? null) === reqModel;
    return !sameTarget;
  });

  return target ? { kind: "move", target, violation } : { kind: "no-target", violation };
}
