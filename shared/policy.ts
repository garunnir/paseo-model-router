// The router's settings document: what the user decides on the settings screen.
// Every object in it is strict: with a misspelt key dropped and its default taken, a profile the user switched off would work.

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

export const ProfileRuleSchema = z.strictObject({
  profileId: z.string().min(1),
  enabled: z.boolean(),
  /** Empty = the profile's default roles. */
  roles: z.array(ProfileRoleSchema),
});
export type ProfileRule = z.infer<typeof ProfileRuleSchema>;

const RuleListSchema = z.array(ProfileRuleSchema);
/**
 * Each category has its own list: order, switches and roles in one say nothing about another. A saved document has all
 * four and no other: a profile missing from a list gets its default rule, which is on in development.
 */
export const RuleListsSchema = z.strictObject({ dev: RuleListSchema, art: RuleListSchema, writing: RuleListSchema, orche: RuleListSchema });
export type RuleLists = z.infer<typeof RuleListsSchema>;

export const ruleLists = (lists: Partial<RuleLists>): RuleLists => ({ dev: [], art: [], writing: [], orche: [], ...lists });

const PctSchema = z.number().min(0).max(99);

export const QuotaThresholdsSchema = z.strictObject({
  fiveHour: PctSchema.default(3),
  weekly: PctSchema.default(3),
});
export type QuotaThresholds = z.infer<typeof QuotaThresholdsSchema>;

/** Per-pool override; a missing kind inherits the global default. */
export const PoolThresholdOverrideSchema = z.strictObject({
  fiveHour: PctSchema.optional(),
  weekly: PctSchema.optional(),
});
export type PoolThresholdOverride = z.infer<typeof PoolThresholdOverrideSchema>;

export const RouterSettingsSchema = z.strictObject({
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

/** A document of another version is unreadable. Old shapes are not converted: that meant guessing who may work. */
export const ROUTER_SETTINGS_VERSION = 4;
