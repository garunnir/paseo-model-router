// What the router works on and answers with.

import { z } from "zod";
import { CategorySchema, DelegateRoleSchema, ProfileRoleSchema, ProfileRuleSchema, QuotaThresholdsSchema } from "./policy.ts";
import { MatchedQuotaWindowSchema, QuotaRemainingSchema } from "./usage.ts";
import { VerdictSchema } from "./verdict.ts";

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

/** What the asker is told. */
export const RouteAnswerSchema = z.object({
  category: CategorySchema,
  role: DelegateRoleSchema,
  picks: z.array(RoutePickSchema),
  warnings: z.array(z.string()),
});
export type RouteAnswer = z.infer<typeof RouteAnswerSchema>;

export interface RouteSkipped {
  profileId: string;
  name: string;
  reason: string;
}

export interface RouteDecision extends RouteAnswer {
  skipped: RouteSkipped[];
  /** Whether the request was for a session that only reads: asked for as such, or by its role. */
  readOnly: boolean;
}

/** Without the models passed over: they matter only when nobody is picked, and then a warning names them. */
export const toAnswer = ({ category, role, picks, warnings }: RouteDecision): RouteAnswer => ({ category, role, picks, warnings });

export const EffectiveProfileRowSchema = z.object({
  profile: RouterProfileSchema,
  rule: ProfileRuleSchema,
  verdict: VerdictSchema,
  remaining: QuotaRemainingSchema,
  thresholds: QuotaThresholdsSchema,
});
export type EffectiveProfileRow = z.infer<typeof EffectiveProfileRowSchema>;

export const PreviewSnapshotSchema = z.object({
  fetchedAt: z.string(),
  /** The saved policy all of this was computed from. The policy may be saved again before the answer arrives. */
  policyRevision: z.string(),
  knownProviders: z.array(z.string()),
  disabledProviders: z.array(z.string()),
  /** Per category, in its priority order. */
  rows: z.record(CategorySchema, z.array(EffectiveProfileRowSchema)),
  /** Each profile once, for picking by hand: usable when it is in any category. */
  effectiveRows: z.array(EffectiveProfileRowSchema),
  poolRemaining: z.record(z.string(), QuotaRemainingSchema).default({}),
  decisions: z.record(CategorySchema, z.record(ProfileRoleSchema, RouteAnswerSchema)),
});
export type PreviewSnapshot = z.infer<typeof PreviewSnapshotSchema>;
