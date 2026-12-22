// The router's settings document: what the user decides on the settings screen.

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
