// How much quota has to be left, and whether it is.

import type { QuotaThresholds, RouterSettings } from "../../shared/policy.ts";
import { listQuotaPools, quotaPoolKey } from "../../shared/quota-pools.ts";
import type { LimitingWindows, NormalizedUsageProvider, QuotaRemaining, QuotaWindowKind } from "../../shared/usage.ts";
import { matchQuotaPool, type QuotaEvaluation } from "../usage/remaining.ts";

/** Effective floors for one pool: pool override per kind, else the global default. */
export function resolveQuotaThresholds(
  provider: string,
  model: string | null | undefined,
  settings: RouterSettings,
): QuotaThresholds {
  const map = settings.quotaThresholdsByPool ?? {};
  const poolKey = quotaPoolKey(provider, model);
  const provKey = provider.toLowerCase();
  // Colon-scoped sub-pools (antigravity:3p / antigravity:gemini) may inherit a legacy provider-level override,
  // whereas distinct pools like `opencode-go` vs `opencode` have separate rows in settings and inherit global defaults directly.
  const overrides = [map[poolKey], poolKey.startsWith(`${provKey}:`) ? map[provKey] : undefined];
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

export function formatWindowsSummary(quota: QuotaEvaluation): string {
  if (quota.windows.length === 0) return quota.status;
  return quota.windows.map((w) => `${w.id}=${w.remainingPct}%`).join(", ");
}

export function computePoolWindows(
  knownProviders: readonly string[],
  usage: readonly NormalizedUsageProvider[],
  settings: RouterSettings,
  nowMs?: number,
): Record<string, LimitingWindows> {
  const result: Record<string, LimitingWindows> = {};
  for (const pool of listQuotaPools(knownProviders, settings.quotaThresholdsByPool)) {
    result[pool.key] = matchQuotaPool(pool.key, usage, nowMs).limiting;
  }
  return result;
}

export const remainingOf = ({ fiveHour, weekly }: LimitingWindows): QuotaRemaining => ({
  fiveHour: fiveHour?.remainingPct ?? null,
  weekly: weekly?.remainingPct ?? null,
});
