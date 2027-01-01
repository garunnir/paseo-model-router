// What the router works on and answers with.

import { z } from "zod";
import { ScheduleStateSchema } from "./schedule.ts";
import { type Category, CategorySchema, DelegateRoleSchema, ProfileRoleSchema, ProfileRuleSchema, QuotaThresholdsSchema } from "./policy.ts";
import { UrgentStateSchema } from "./urgent.ts";
import { LimitingWindowsSchema, MatchedQuotaWindowSchema, QuotaRemainingSchema } from "./usage.ts";
import { staffKey } from "./staff/staff-key.ts";
import { type ChatModel, isSameModel, UnusableSchema, VerdictSchema } from "./verdict.ts";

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
  /** Only when nobody is picked and somebody only rests by schedule: when the first of them is back (ISO). */
  nextAvailableAt: z.string().optional(),
});
export type RouteAnswer = z.infer<typeof RouteAnswerSchema>;

export interface RouteSkipped {
  profileId: string;
  name: string;
  reason: string;
}

/** Somebody whom only their schedule kept from being picked. */
export interface RouteResting {
  pick: RoutePick;
  /** In ms; null = the schedule never lets them work. */
  until: number | null;
}

/** When the first of them is back, as a part of an answer; nothing when nobody is known to come back. */
export function firstBack(resting: readonly Pick<RouteResting, "until">[]): { nextAvailableAt?: string } {
  const times = resting.flatMap(({ until }) => until ?? []);
  return times.length > 0 ? { nextAvailableAt: new Date(Math.min(...times)).toISOString() } : {};
}

export interface RouteDecision extends RouteAnswer {
  skipped: RouteSkipped[];
  resting: RouteResting[];
  /** Whether the request was for a session that only reads: asked for as such, or by its role. */
  readOnly: boolean;
}

/** Without the models passed over: they matter only when nobody is picked, and then a warning names them. */
export const toAnswer = ({ category, role, picks, warnings, nextAvailableAt }: RouteDecision): RouteAnswer => ({
  category, role, picks, warnings, ...(nextAvailableAt ? { nextAvailableAt } : {}),
});

export const EffectiveProfileRowSchema = z.object({
  profile: RouterProfileSchema,
  rule: ProfileRuleSchema,
  verdict: VerdictSchema,
  /** Null = it has no schedule. */
  schedule: ScheduleStateSchema.nullable(),
  remaining: QuotaRemainingSchema,
  windows: LimitingWindowsSchema,
  thresholds: QuotaThresholdsSchema,
});
export type EffectiveProfileRow = z.infer<typeof EffectiveProfileRowSchema>;

/** The profile for a chat that has to leave its model: that of the same employee when there is one, else `anyone`. Null = nobody can. */
const TakerSchema = z.object({
  /** By `staffKey` of the model the chat leaves. */
  sameStaff: z.record(z.string(), z.string()),
  anyone: z.string().nullable(),
});

/** A model nobody may work with, and who takes a chat over from it. */
export const TakeoverSchema = z.object({
  provider: z.string(),
  /** Left out = every model of the provider, those no profile runs (any more) included: it is blocked or disabled as a whole. */
  model: z.string().nullable().optional(),
  cause: UnusableSchema,
  /** The ID of the profile, by the category of the chat. */
  takers: z.record(CategorySchema, TakerSchema),
});
export type Takeover = z.infer<typeof TakeoverSchema>;

/** By provider and model, as a chat names no profile. Null = the chat may go on with its model. */
export const takeoverOf = (takeovers: readonly Takeover[], chat: ChatModel): Takeover | null =>
  takeovers.find(({ provider, model }) => isSameModel({ provider, model: model === undefined ? chat.model : model }, chat)) ?? null;

export const takerOf = ({ takers }: Takeover, category: Category, model: string | null): string | null => {
  const { sameStaff, anyone } = takers[category];
  const employee = staffKey(model);
  return employee && Object.hasOwn(sameStaff, employee) ? sameStaff[employee] : anyone;
};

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
  poolWindows: z.record(z.string(), LimitingWindowsSchema),
  urgent: UrgentStateSchema,
  decisions: z.record(CategorySchema, z.record(ProfileRoleSchema, RouteAnswerSchema)),
  /** Empty also while the user has running chats left alone (`midSessionSwitch`). */
  takeovers: z.array(TakeoverSchema).default([]),
});
export type PreviewSnapshot = z.infer<typeof PreviewSnapshotSchema>;
