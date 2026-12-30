// Paseo's usage reports in one shape.

import type { NormalizedUsageProvider, NormalizedUsageWindow } from "../../shared/usage.ts";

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
 * 2) `paseo.providers.listUsage()` SDK output (`{ fetchedAt, providers: [{ providerId, status, windows }] }`): one time for all.
 */
export function normalizeUsageReports(raw: unknown): NormalizedUsageProvider[] {
  const entries = Array.isArray(raw) ? raw : (raw as { providers?: unknown } | null)?.providers;
  if (!Array.isArray(entries)) return [];
  const readAt = (from: object) => ("fetchedAt" in from && typeof from.fetchedAt === "string" ? from.fetchedAt : null);
  return entries.flatMap((entry): NormalizedUsageProvider[] => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as Record<string, unknown>;
    const providerId = [item.sourceId, item.providerId].find((id) => typeof id === "string" && id) as string | undefined;
    if (!providerId) return [];
    const report = (item.report && typeof item.report === "object" ? item.report : item) as Record<string, unknown>;
    return [
      {
        providerId: providerId.toLowerCase(),
        status: report.status === "available" || report.status === "unavailable" ? report.status : "unknown",
        fetchedAt: readAt(item) ?? readAt(raw as object),
        refresh: typeof item.refresh === "string" ? item.refresh : null,
        windows: (Array.isArray(report.windows) ? report.windows : [])
          .map((w) => (w && typeof w === "object" ? normalizeWindow(w as Record<string, unknown>) : null))
          .filter((w): w is NormalizedUsageWindow => w !== null),
      },
    ];
  });
}
