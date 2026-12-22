import { z } from "zod";

/** `orchestrator` = the user's own chat. The other three are roles work is handed out in. */
export const ProfileRoleSchema = z.enum(["primary", "light", "advisor", "orchestrator"]);
export type ProfileRole = z.infer<typeof ProfileRoleSchema>;

/** What `pick_model` and the CLI may be asked for. */
export const DelegateRoleSchema = z.enum(["primary", "light", "advisor", "diverse"]);
export type DelegateRole = z.infer<typeof DelegateRoleSchema>;

/** Every seat the router fills. Only the router itself asks for `orchestrator` (mid-session move of the user's chat). */
export const RouterRoleSchema = z.enum([...DelegateRoleSchema.options, "orchestrator"]);
export type RouterRole = z.infer<typeof RouterRoleSchema>;

/** Tagged `orchestrator` and nothing else: no other role's request gets this profile, not even as a fallback. */
export const isOrchestratorOnly = (roles: readonly ProfileRole[]): boolean =>
  roles.length > 0 && roles.every((role) => role === "orchestrator");

export const GuardModeSchema = z.enum(["block-only", "auto-fallback"]);
export type GuardMode = z.infer<typeof GuardModeSchema>;

export const UnknownUsagePolicySchema = z.enum(["allow", "skip"]);
export type UnknownUsagePolicy = z.infer<typeof UnknownUsagePolicySchema>;

/** off = never touch a running session; handover = after a turn, move the chat to another quota pool. */
export const MidSessionSwitchSchema = z.enum(["off", "handover"]);
export type MidSessionSwitch = z.infer<typeof MidSessionSwitchSchema>;

export const ProfileRuleSchema = z.object({
  profileId: z.string().min(1),
  enabled: z.boolean().default(true),
  roles: z.array(ProfileRoleSchema).default(["primary"]),
});
export type ProfileRule = z.infer<typeof ProfileRuleSchema>;

/**
 * Quota windows fall into two buckets with separate floors:
 * - fiveHour: short windows (< 1 day: 5h / session) that reset within hours.
 * - weekly:   long windows (>= 1 day: weekly, per-model weekly, 30-day) that reset in days.
 */
export const QuotaWindowKindSchema = z.enum(["fiveHour", "weekly"]);
export type QuotaWindowKind = z.infer<typeof QuotaWindowKindSchema>;
export const QUOTA_WINDOW_KINDS: readonly QuotaWindowKind[] = ["fiveHour", "weekly"];

const PctSchema = z.number().min(0).max(99);

export const QuotaThresholdsSchema = z.object({
  fiveHour: PctSchema.default(3),
  weekly: PctSchema.default(3),
});
export type QuotaThresholds = z.infer<typeof QuotaThresholdsSchema>;

/** Per-pool override; a missing kind inherits the global default. */
export const PoolThresholdOverrideSchema = z.object({
  fiveHour: PctSchema.optional(),
  weekly: PctSchema.optional(),
});
export type PoolThresholdOverride = z.infer<typeof PoolThresholdOverrideSchema>;

export const RouterSettingsSchema = z.object({
  entries: z.array(ProfileRuleSchema).default([]),
  quotaThresholds: QuotaThresholdsSchema.default({ fiveHour: 3, weekly: 3 }),
  quotaThresholdsByPool: z.record(z.string().min(1), PoolThresholdOverrideSchema).default({}),
  blockedProviders: z.array(z.string().min(1)).default(["codex"]),
  unknownUsagePolicy: UnknownUsagePolicySchema.default("skip"),
  createGuardMode: GuardModeSchema.default("block-only"),
  midSessionSwitch: MidSessionSwitchSchema.default("handover"),
  /** Model pickers show only the models of the agent profiles (server/picker-models.ts). */
  profileModelsOnly: z.boolean().default(true),
  injectAgentTool: z.boolean().default(true),
  injectSystemPromptHint: z.boolean().default(true),
});
export type RouterSettings = z.infer<typeof RouterSettingsSchema>;

export const DEFAULT_ROUTER_SETTINGS: RouterSettings = RouterSettingsSchema.parse({});

/** v1 stored one global floor (all windows) + optional per-pool weekly floors. */
export function migrateRouterSettingsV1(values: unknown): unknown {
  if (!values || typeof values !== "object") return values;
  const { minRemainingPct, weeklyMinRemainingPctByPool, ...rest } = values as Record<string, unknown>;
  const globalPct = typeof minRemainingPct === "number" ? minRemainingPct : 3;
  const byPool: Record<string, PoolThresholdOverride> = {};
  if (weeklyMinRemainingPctByPool && typeof weeklyMinRemainingPctByPool === "object") {
    for (const [pool, pct] of Object.entries(weeklyMinRemainingPctByPool)) {
      // v1 applied both floors to weekly windows, so the effective weekly floor was the max.
      if (typeof pct === "number") byPool[pool] = { weekly: Math.max(globalPct, pct) };
    }
  }
  return {
    ...rest,
    quotaThresholds: { fiveHour: globalPct, weekly: globalPct },
    quotaThresholdsByPool: byPool,
  };
}

export const RouterProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: z.string(),
  model: z.string().nullable(),
  modeId: z.string().nullable(),
  thinkingOptionId: z.string().nullable(),
  options: z.record(z.string(), z.unknown()).optional(),
  notes: z.string().nullable().optional(),
});
export type RouterProfile = z.infer<typeof RouterProfileSchema>;

export const NormalizedUsageWindowSchema = z.object({
  id: z.string(),
  label: z.string(),
  remainingPct: z.number().nullable(),
  usedPct: z.number().nullable(),
  resetsAt: z.string().nullable(),
  durationSeconds: z.number().nullable().optional(),
});
export type NormalizedUsageWindow = z.infer<typeof NormalizedUsageWindowSchema>;

export const NormalizedUsageProviderSchema = z.object({
  providerId: z.string(),
  status: z.enum(["available", "unavailable", "unknown"]),
  fetchedAt: z.string().nullable(),
  refresh: z.string().nullable().optional(),
  windows: z.array(NormalizedUsageWindowSchema),
});
export type NormalizedUsageProvider = z.infer<typeof NormalizedUsageProviderSchema>;

export const MatchedQuotaWindowSchema = z.object({
  id: z.string(),
  label: z.string(),
  kind: QuotaWindowKindSchema,
  remainingPct: z.number(),
  resetsAt: z.string().nullable(),
});
export type MatchedQuotaWindow = z.infer<typeof MatchedQuotaWindowSchema>;

export const QuotaRemainingSchema = z.object({
  fiveHour: z.number().nullable(),
  weekly: z.number().nullable(),
});
export type QuotaRemaining = z.infer<typeof QuotaRemainingSchema>;

export const RoutePickSchema = z.object({
  profileId: z.string(),
  name: z.string(),
  provider: z.string(),
  model: z.string().nullable(),
  modeId: z.string().nullable(),
  thinkingOptionId: z.string().nullable(),
  options: z.record(z.string(), z.unknown()).optional(),
  minRemainingPct: z.number().nullable(),
  remaining: QuotaRemainingSchema,
  matchedWindows: z.array(MatchedQuotaWindowSchema),
  reason: z.string(),
  outsideRole: z.boolean(),
  emergencyFallback: z.boolean(),
});
export type RoutePick = z.infer<typeof RoutePickSchema>;

export const RouteSkippedSchema = z.object({
  profileId: z.string(),
  name: z.string(),
  provider: z.string(),
  model: z.string().nullable(),
  minRemainingPct: z.number().nullable(),
  reason: z.string(),
});
export type RouteSkipped = z.infer<typeof RouteSkippedSchema>;

export const RouteDecisionSchema = z.object({
  role: RouterRoleSchema,
  picks: z.array(RoutePickSchema),
  skipped: z.array(RouteSkippedSchema),
  warnings: z.array(z.string()),
});
export type RouteDecision = z.infer<typeof RouteDecisionSchema>;

export const EffectiveProfileRowSchema = z.object({
  profile: RouterProfileSchema,
  rule: ProfileRuleSchema,
  providerDisabledInConfig: z.boolean(),
  providerBlocked: z.boolean(),
  quotaStatus: z.enum(["available", "unavailable", "unknown"]),
  remaining: QuotaRemainingSchema,
  thresholds: QuotaThresholdsSchema,
});
export type EffectiveProfileRow = z.infer<typeof EffectiveProfileRowSchema>;

export const PreviewSnapshotSchema = z.object({
  fetchedAt: z.string(),
  knownProviders: z.array(z.string()),
  disabledProviders: z.array(z.string()),
  effectiveRows: z.array(EffectiveProfileRowSchema),
  poolRemaining: z.record(z.string(), QuotaRemainingSchema).default({}),
  decisions: z.object({
    primary: RouteDecisionSchema,
    light: RouteDecisionSchema,
    advisor: RouteDecisionSchema,
    orchestrator: RouteDecisionSchema,
  }),
});
export type PreviewSnapshot = z.infer<typeof PreviewSnapshotSchema>;

export function inferDefaultRoles(profile: Pick<RouterProfile, "provider" | "model" | "name">): ProfileRole[] {
  const haystack = `${profile.provider}/${profile.model ?? ""} ${profile.name}`.toLowerCase();
  if (/(?:^|[-_/\s])(carbon|sonnet|haiku|flash|mini|lite)(?:$|[-_/\s])/.test(haystack)) {
    return ["light", "advisor"];
  }
  if (/(?:^|[-_/\s])neon(?:$|[-_/\s])/.test(haystack)) {
    return ["primary", "advisor"];
  }
  if (/antigravity/.test(profile.provider.toLowerCase()) && /claude/.test(haystack)) {
    return ["primary", "light"];
  }
  return ["primary"];
}

/** Listed even when Paseo reports nothing about them. */
export const BUILTIN_PROVIDERS: readonly string[] = ["antigravity", "claude", "codex", "opencode"];

export interface QuotaPoolDescriptor {
  key: string;
  provider: string;
  label: string;
}

export function quotaPoolKey(provider: string, model?: string | null): string {
  const prov = provider.toLowerCase();
  if (prov === "antigravity") {
    return /gemini/i.test(model ?? "") ? "antigravity:gemini" : "antigravity:3p";
  }
  return prov;
}

export function listQuotaPools(
  knownProviders: readonly string[],
  configuredPools?: Readonly<Record<string, unknown>>,
): QuotaPoolDescriptor[] {
  const pools: QuotaPoolDescriptor[] = [];
  const seen = new Set<string>();

  for (const rawProv of knownProviders) {
    const prov = rawProv.toLowerCase();
    if (prov === "antigravity") {
      if (!seen.has("antigravity:3p")) {
        seen.add("antigravity:3p");
        pools.push({
          key: "antigravity:3p",
          provider: "antigravity",
          label: "antigravity (Claude · GPT)",
        });
      }
      if (!seen.has("antigravity:gemini")) {
        seen.add("antigravity:gemini");
        pools.push({
          key: "antigravity:gemini",
          provider: "antigravity",
          label: "antigravity (Gemini)",
        });
      }
    } else if (!seen.has(prov)) {
      seen.add(prov);
      pools.push({ key: prov, provider: rawProv, label: rawProv });
    }
  }

  for (const key of Object.keys(configuredPools ?? {})) {
    const normalized = key.toLowerCase();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    const provider = normalized.split(":")[0] || normalized;
    pools.push({ key: normalized, provider, label: normalized });
  }

  return pools;
}

const DAY_SECONDS = 86400;

export function quotaWindowKind(window: {
  id: string;
  label: string;
  durationSeconds?: number | null;
}): QuotaWindowKind {
  if (typeof window.durationSeconds === "number" && Number.isFinite(window.durationSeconds)) {
    return window.durationSeconds < DAY_SECONDS ? "fiveHour" : "weekly";
  }
  const hay = `${window.id} ${window.label}`.toLowerCase();
  const seconds = /\b(\d+)s\b/.exec(hay);
  if (seconds) return Number(seconds[1]) < DAY_SECONDS ? "fiveHour" : "weekly";
  if (/week|day|month|\d+d\b/.test(hay)) return "weekly";
  return "fiveHour";
}

export function inferDefaultEnabled(
  profile: Pick<RouterProfile, "provider">,
  blockedProviders: readonly string[],
): boolean {
  const provider = profile.provider.toLowerCase();
  if (provider === "opencode") return false;
  if (blockedProviders.some((b) => b.toLowerCase() === provider)) return false;
  return true;
}
