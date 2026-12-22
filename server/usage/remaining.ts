// What is left of a pool's quota.

import { quotaPoolKey, selectWindowsForPool } from "../../shared/quota-pools.ts";
import {
  type MatchedQuotaWindow,
  type NormalizedUsageProvider,
  type QuotaRemaining,
  quotaWindowKind,
} from "../../shared/usage.ts";

export interface QuotaEvaluation {
  status: "available" | "unavailable" | "unknown";
  minRemainingPct: number | null;
  /** Lowest remaining % per window kind (null = no window of that kind). */
  remaining: QuotaRemaining;
  windows: MatchedQuotaWindow[];
  fetchedAt: string | null;
  stale: boolean;
}

const NO_REMAINING: QuotaRemaining = { fiveHour: null, weekly: null };

const STALE_MS = 30 * 60 * 1000;

export function matchQuotaPool(
  poolKey: string,
  usageList: readonly NormalizedUsageProvider[],
  nowMs: number = Date.now(),
  model?: string | null,
): QuotaEvaluation {
  const prov = poolKey.split(":")[0].toLowerCase();
  const candidates = usageList.filter((u) => u.providerId.toLowerCase() === prov);
  if (candidates.length === 0) {
    return {
      status: "unknown",
      minRemainingPct: null,
      remaining: NO_REMAINING,
      windows: [],
      fetchedAt: null,
      stale: false,
    };
  }

  // Prefer an available report; if multiple accounts exist for one provider, pick the one with highest remaining quota.
  const available = candidates.filter((c) => c.status === "available");
  if (available.length === 0) {
    const first = candidates[0];
    return {
      status: first.status,
      minRemainingPct: null,
      remaining: NO_REMAINING,
      windows: [],
      fetchedAt: first.fetchedAt,
      stale: false,
    };
  }

  let best: QuotaEvaluation | null = null;
  for (const report of available) {
    const selected = selectWindowsForPool(poolKey, report.windows, model);
    const matched: MatchedQuotaWindow[] = [];
    for (const w of selected) {
      if (w.remainingPct === null) continue;
      const rounded = Math.round(w.remainingPct * 10) / 10;
      matched.push({
        id: w.id,
        label: w.label,
        kind: quotaWindowKind(w),
        remainingPct: rounded,
        resetsAt: w.resetsAt,
      });
    }
    const lowest = (list: MatchedQuotaWindow[]) =>
      list.length > 0 ? Math.min(...list.map((w) => w.remainingPct)) : null;
    const minRemainingPct = lowest(matched);
    const remaining = {
      fiveHour: lowest(matched.filter((w) => w.kind === "fiveHour")),
      weekly: lowest(matched.filter((w) => w.kind === "weekly")),
    };
    const fetchedMs = report.fetchedAt ? Date.parse(report.fetchedAt) : Number.NaN;
    const stale =
      report.refresh === "manual" && Number.isFinite(fetchedMs) && nowMs - fetchedMs > STALE_MS;

    const evalResult: QuotaEvaluation = {
      status: matched.length > 0 ? "available" : "unknown",
      minRemainingPct,
      remaining,
      windows: matched,
      fetchedAt: report.fetchedAt,
      stale,
    };

    if (
      !best ||
      (evalResult.minRemainingPct ?? -1) > (best.minRemainingPct ?? -1)
    ) {
      best = evalResult;
    }
  }

  return (
    best ?? {
      status: "unknown",
      minRemainingPct: null,
      remaining: NO_REMAINING,
      windows: [],
      fetchedAt: null,
      stale: false,
    }
  );
}

export function matchQuotaWindows(
  provider: string,
  model: string | null | undefined,
  usageList: readonly NormalizedUsageProvider[],
  nowMs: number = Date.now(),
): QuotaEvaluation {
  return matchQuotaPool(quotaPoolKey(provider, model), usageList, nowMs, model);
}
