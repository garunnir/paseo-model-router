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

const RuleListSchema = z.array(ProfileRuleSchema).default([]);
/** Each category has its own list: order, switches and roles in one say nothing about another. */
export const RuleListsSchema = z.object({ dev: RuleListSchema, art: RuleListSchema, writing: RuleListSchema, orche: RuleListSchema });
export type RuleLists = z.infer<typeof RuleListsSchema>;

export const ruleLists = (lists: Partial<RuleLists>): RuleLists => ({ dev: [], art: [], writing: [], orche: [], ...lists });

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
  entries: RuleListsSchema.default(ruleLists({})),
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

const V3CellsSchema = z.array(ProfileRoleSchema).default([]);
const V3RolesSchema = z
  .object({ dev: V3CellsSchema, art: V3CellsSchema, writing: V3CellsSchema, orche: V3CellsSchema })
  .default({ dev: ["primary"], art: [], writing: [], orche: [] });

/**
 * v3 stored one list for all categories, with the roles per category. A category without roles becomes a switch that is off.
 * Broken roles stay as they are, for the schema to refuse: guessing could hand out a profile that is for the user's chat only.
 */
function migrateV3(values: unknown): unknown {
  const entries = (values as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries)) return values;
  const tables = entries.map((entry) => V3RolesSchema.safeParse(entry?.roles).data);
  if (tables.includes(undefined)) return values;
  const rule = (entry: object, index: number, category: Category) => {
    const table = tables[index]!;
    // Nothing anywhere meant "not set yet": the profile's default roles, in development.
    const unset = category === "dev" && CATEGORIES.every((c) => table[c].length === 0);
    const roles = table[category];
    return unset || roles.length > 0 ? { ...entry, roles } : { ...entry, enabled: false, roles: ["primary"] };
  };
  return {
    ...(values as object),
    entries: Object.fromEntries(CATEGORIES.map((category) => [category, entries.map((entry, index) => rule(entry, index, category))])),
  };
}

export const ROUTER_SETTINGS_VERSION = 4;

export function migrateRouterSettings(values: unknown, fromVersion: number): unknown {
  const v2 = fromVersion < 2 ? migrateV1(values) : values;
  const v3 = fromVersion < 3 ? migrateV2(v2) : v2;
  return fromVersion < 4 ? migrateV3(v3) : v3;
}
