// The router's settings document: what the user decides on the settings screen.

import { z } from "zod";

/** What the work is. `orche` = the user's own chat and planning. */
export const CategorySchema = z.enum(["dev", "art", "writing", "orche"]);
export type Category = z.infer<typeof CategorySchema>;
export const CATEGORIES = CategorySchema.options;

/** How a profile serves within a category. */
export const ProfileRoleSchema = z.enum(["primary", "light", "advisor"]);
export type ProfileRole = z.infer<typeof ProfileRoleSchema>;

/** What the router may be asked for: `diverse` = any role of the category. */
export const DelegateRoleSchema = z.enum([...ProfileRoleSchema.options, "diverse"]);
export type DelegateRole = z.infer<typeof DelegateRoleSchema>;

const CellsSchema = z.array(ProfileRoleSchema).default([]);
/** The roles a profile has in each category; none in a category = never asked for that work. */
export const RoleTableSchema = z.object({ dev: CellsSchema, art: CellsSchema, writing: CellsSchema, orche: CellsSchema });
export type RoleTable = z.infer<typeof RoleTableSchema>;

export const roleTable = (cells: Partial<RoleTable>): RoleTable => ({ dev: [], art: [], writing: [], orche: [], ...cells });
export const hasRoles = (roles: RoleTable): boolean => CATEGORIES.some((category) => roles[category].length > 0);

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
  roles: RoleTableSchema.default(roleTable({ dev: ["primary"] })),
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
  /** Model pickers show only the models of the agent profiles (server/picker/). */
  profileModelsOnly: z.boolean().default(true),
  injectAgentTool: z.boolean().default(true),
  injectSystemPromptHint: z.boolean().default(true),
});
export type RouterSettings = z.infer<typeof RouterSettingsSchema>;

export const DEFAULT_ROUTER_SETTINGS: RouterSettings = RouterSettingsSchema.parse({});

/** v1 stored one global floor (all windows) + optional per-pool weekly floors. */
function migrateV1(values: unknown): unknown {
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

/** v2 stored one list of roles, `orchestrator` among them: the seat of the user's own chat. */
function migrateV2(values: unknown): unknown {
  const entries = (values as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries)) return values;
  return {
    ...(values as object),
    entries: entries.map((entry) => {
      const roles: unknown = entry?.roles;
      if (!Array.isArray(roles)) return entry;
      return {
        ...entry,
        roles: { dev: roles.filter((role) => role !== "orchestrator"), orche: roles.includes("orchestrator") ? ["primary"] : [] },
      };
    }),
  };
}

export const ROUTER_SETTINGS_VERSION = 3;

export function migrateRouterSettings(values: unknown, fromVersion: number): unknown {
  const v2 = fromVersion < 2 ? migrateV1(values) : values;
  return fromVersion < 3 ? migrateV2(v2) : v2;
}
