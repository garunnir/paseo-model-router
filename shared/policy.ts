// The router's settings document: what the user decides on the settings screen.
// A saved document is whole: every key is there and no other. A default standing in for a key that is missing or
// misspelt would let a profile work that the user switched off.

import { z } from "zod";
import { ProfileScheduleSchema } from "./schedule.ts";

/** What the work is. `orche` = the user's own chat and planning. */
export const CategorySchema = z.enum(["dev", "art", "writing", "orche"]);
export type Category = z.infer<typeof CategorySchema>;
export const CATEGORIES = CategorySchema.options;

/** How a profile serves within a category. */
export const ProfileRoleSchema = z.enum(["primary", "light", "advisor", "reader"]);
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

/** One rule for a profile: with two it would have two switches. */
const RuleListSchema = z
  .array(ProfileRuleSchema)
  .refine((rules) => new Set(rules.map((rule) => rule.profileId)).size === rules.length, "a profile is listed twice");
/**
 * Each category has its own list: order, switches and roles in one say nothing about another. A saved document has all
 * four and no other: a profile missing from a list gets its default rule, which is on in development.
 */
export const RuleListsSchema = z.strictObject({ dev: RuleListSchema, art: RuleListSchema, writing: RuleListSchema, orche: RuleListSchema });
export type RuleLists = z.infer<typeof RuleListsSchema>;

export const ruleLists = (lists: Partial<RuleLists>): RuleLists => ({ dev: [], art: [], writing: [], orche: [], ...lists });

const PctSchema = z.number().min(0).max(99);

export const QuotaThresholdsSchema = z.strictObject({
  fiveHour: PctSchema,
  weekly: PctSchema,
});
export type QuotaThresholds = z.infer<typeof QuotaThresholdsSchema>;

/** Per-pool override; a missing kind inherits the global default. */
export const PoolThresholdOverrideSchema = z.strictObject({
  fiveHour: PctSchema.optional(),
  weekly: PctSchema.optional(),
});
export type PoolThresholdOverride = z.infer<typeof PoolThresholdOverrideSchema>;

/** The document as saved. Nothing in it has a default; `schedules` alone may be missing, which says that nobody has one. */
export const SavedRouterSettingsSchema = z.strictObject({
  entries: RuleListsSchema,
  quotaThresholds: QuotaThresholdsSchema,
  quotaThresholdsByPool: z.record(z.string().min(1), PoolThresholdOverrideSchema),
  blockedProviders: z.array(z.string().min(1)),
  unknownUsagePolicy: UnknownUsagePolicySchema,
  createGuardMode: GuardModeSchema,
  midSessionSwitch: MidSessionSwitchSchema,
  /** Model pickers show only the models of the agent profiles (server/picker/). */
  profileModelsOnly: z.boolean(),
  injectSystemPromptHint: z.boolean(),
  /** By the ID of the profile: when it works, in every category alike. One that is not here always does. */
  schedules: z.record(z.string().min(1), ProfileScheduleSchema).optional(),
});
export type RouterSettings = z.infer<typeof SavedRouterSettingsSchema>;

export const DEFAULT_ROUTER_SETTINGS: RouterSettings = {
  entries: ruleLists({}),
  quotaThresholds: { fiveHour: 3, weekly: 3 },
  quotaThresholdsByPool: {},
  blockedProviders: ["codex"],
  unknownUsagePolicy: "skip",
  createGuardMode: "block-only",
  midSessionSwitch: "handover",
  profileModelsOnly: true,
  injectSystemPromptHint: true,
};

const isEmpty = (values: unknown) =>
  typeof values === "object" && values !== null && !Array.isArray(values) && Object.keys(values).length === 0;

/**
 * What Paseo hands the plugin. `{}` is what it passes when nothing is saved and on a reset: the defaults. Anything
 * else is a saved document.
 */
export const RouterSettingsSchema = z.preprocess(
  (values) => (isEmpty(values) ? DEFAULT_ROUTER_SETTINGS : values),
  SavedRouterSettingsSchema,
);

/** A document of another version is unreadable. Old shapes are not converted: that meant guessing who may work. */
export const ROUTER_SETTINGS_VERSION = 4;
