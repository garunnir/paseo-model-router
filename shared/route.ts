// What the router works on and answers with.

import { z } from "zod";
import { ProfileRuleSchema, QuotaThresholdsSchema, RouterRoleSchema } from "./policy.ts";
import { MatchedQuotaWindowSchema, QuotaRemainingSchema } from "./usage.ts";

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
