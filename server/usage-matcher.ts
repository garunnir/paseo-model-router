import {
  quotaPoolKey,
  quotaWindowKind,
  type MatchedQuotaWindow,
  type NormalizedUsageProvider,
  type NormalizedUsageWindow,
  type QuotaRemaining,
} from "../shared/types.ts";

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

function toRemainingPct(window: {
  remainingPct?: number | null;
  usedPct?: number | null;
}): number | null {
  if (typeof window.remainingPct === "number" && Number.isFinite(window.remainingPct)) {
    return Math.max(0, Math.min(100, window.remainingPct));
  }
  if (typeof window.usedPct === "number" && Number.isFinite(window.usedPct)) {
    return Math.max(0, Math.min(100, 100 - window.usedPct));
  }
  return null;
}

function normalizeWindow(raw: Record<string, unknown>): NormalizedUsageWindow | null {
  const id = typeof raw.id === "string" ? raw.id : null;
  if (!id) return null;
  const label = typeof raw.label === "string" && raw.label.length > 0 ? raw.label : id;
  const remainingPct = toRemainingPct({
    remainingPct: typeof raw.remainingPct === "number" ? raw.remainingPct : null,
    usedPct: typeof raw.usedPct === "number" ? raw.usedPct : null,
  });
  const usedPct =
    typeof raw.usedPct === "number" && Number.isFinite(raw.usedPct) ? raw.usedPct : null;
  const resetsAt = typeof raw.resetsAt === "string" ? raw.resetsAt : null;
  const durationSeconds =
    typeof raw.durationSeconds === "number" && Number.isFinite(raw.durationSeconds)
      ? raw.durationSeconds
      : null;
  return {
    id,
    label,
    remainingPct,
    usedPct,
    resetsAt,
    ...(durationSeconds !== null ? { durationSeconds } : {}),
  };
}

/**
 * Normalize either:
 * 1) `paseo usage --json` CLI output (array of `{ sourceId, fetchedAt, refresh, report: { status, windows } }`), or
 * 2) `paseo.providers.listUsage()` SDK output (`{ providers: [{ providerId, status, fetchedAt, windows }] }`).
 */
export function normalizeUsageReports(raw: unknown): NormalizedUsageProvider[] {
  const list: NormalizedUsageProvider[] = [];

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const providerId =
        typeof obj.sourceId === "string"
          ? obj.sourceId
          : typeof obj.providerId === "string"
            ? obj.providerId
            : null;
      if (!providerId) continue;
      const report =
        obj.report && typeof obj.report === "object"
          ? (obj.report as Record<string, unknown>)
          : obj;
      const rawStatus = typeof report.status === "string" ? report.status : "unknown";
      const status: NormalizedUsageProvider["status"] =
        rawStatus === "available"
          ? "available"
          : rawStatus === "unavailable"
            ? "unavailable"
            : "unknown";
      const rawWindows = Array.isArray(report.windows) ? report.windows : [];
      const windows = rawWindows
        .map((w) => (w && typeof w === "object" ? normalizeWindow(w as Record<string, unknown>) : null))
        .filter((w): w is NormalizedUsageWindow => w !== null);
      list.push({
        providerId: providerId.toLowerCase(),
        status,
        fetchedAt: typeof obj.fetchedAt === "string" ? obj.fetchedAt : null,
        refresh: typeof obj.refresh === "string" ? obj.refresh : null,
        windows,
      });
    }
    return list;
  }

  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const providers = Array.isArray(obj.providers) ? obj.providers : [];
    for (const entry of providers) {
      if (!entry || typeof entry !== "object") continue;
      const p = entry as Record<string, unknown>;
      const providerId = typeof p.providerId === "string" ? p.providerId : null;
      if (!providerId) continue;
      const rawStatus = typeof p.status === "string" ? p.status : "unknown";
      const status: NormalizedUsageProvider["status"] =
        rawStatus === "available"
          ? "available"
          : rawStatus === "unavailable"
            ? "unavailable"
            : "unknown";
      const rawWindows = Array.isArray(p.windows) ? p.windows : [];
      const windows = rawWindows
        .map((w) => (w && typeof w === "object" ? normalizeWindow(w as Record<string, unknown>) : null))
        .filter((w): w is NormalizedUsageWindow => w !== null);
      list.push({
        providerId: providerId.toLowerCase(),
        status,
        fetchedAt: typeof p.fetchedAt === "string" ? p.fetchedAt : null,
        refresh: typeof p.refresh === "string" ? p.refresh : null,
        windows,
      });
    }
  }

  return list;
}

function selectWindowsForPool(
  poolKey: string,
  windows: readonly NormalizedUsageWindow[],
  model?: string | null,
): NormalizedUsageWindow[] {
  const pool = poolKey.toLowerCase();

  if (pool === "antigravity:gemini") {
    return windows.filter((w) => {
      const id = w.id.toLowerCase();
      const label = w.label.toLowerCase();
      return id.startsWith("gemini-") || id === "gemini" || label.includes("gemini");
    });
  }

  if (pool === "antigravity:3p") {
    return windows.filter((w) => {
      const id = w.id.toLowerCase();
      const label = w.label.toLowerCase();
      return (
        id.startsWith("3p-") ||
        id === "3p" ||
        label.includes("claude") ||
        label.includes("gpt")
      );
    });
  }

  if (pool === "claude") {
    const mod = (model ?? "").toLowerCase();
    const allowedIds = new Set<string>(["five_hour", "weekly"]);
    if (/fable/.test(mod)) allowedIds.add("weekly_model_fable");
    if (/sonnet/.test(mod)) allowedIds.add("weekly_model_sonnet");
    if (/opus/.test(mod)) allowedIds.add("weekly_model_opus");
    const matched = windows.filter((w) => allowedIds.has(w.id.toLowerCase()));
    return matched.length > 0 ? matched : [...windows];
  }

  return [...windows];
}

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
