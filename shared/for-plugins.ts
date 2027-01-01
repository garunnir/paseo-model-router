// What other plugins ask the router: whom it picks for a session they start, and the usage it has read (RPCs in `contracts.ts`).

import { z } from "zod";
import { NormalizedUsageProviderSchema, NormalizedUsageWindowSchema } from "./usage.ts";

/** What a session is created with. `provider` = `<provider>/<model>`. A setting left out is one the profile leaves open. */
export const LaunchSchema = z.object({
  provider: z.string(),
  settings: z.object({ modeId: z.string().optional(), thinkingOptionId: z.string().optional(), features: z.record(z.string(), z.unknown()).optional() }),
  /** Those the new session is to carry. Empty = the asker says what kind of session it is. */
  labels: z.record(z.string(), z.string()),
});
export type Launch = z.infer<typeof LaunchSchema>;

/** `unknown` = Paseo does not say how long it is, as for some of Codex: never proof of a short or a weekly one. */
const PasWindowKindSchema = z.enum(["short", "weekly", "unknown"]);
export type PasWindowKind = z.infer<typeof PasWindowKindSchema>;
/**
 * What is known of a kind of window. `observed` = there is a number. `disabled` = the provider has switched it off for now.
 * `unobserved` = it is there without a number. `none` = the provider was heard and has no such window. `unknown` = nothing can be said.
 */
const PasWindowStateSchema = z.enum(["observed", "disabled", "unobserved", "none", "unknown"]);
export type PasWindowState = z.infer<typeof PasWindowStateSchema>;
/** Why the user's settings keep a profile from the assistant's chat. The quota is never a reason here. `resting` = by its schedule, for now: it takes no new chat, and one it is in goes on. */
const PasBlockedReasonSchema = z.enum(["provider-blocked", "provider-disabled", "off", "resting", "no-model", "same-model-listed-before"]);
export type PasBlockedReason = z.infer<typeof PasBlockedReasonSchema>;

export const PasCandidateSchema = z.object({
  /** When the usage was read; null = never. */
  observedAt: z.string().nullable(),
  profileId: z.string(),
  name: z.string(),
  provider: z.string(),
  /** For a provider the user has made: what it is built on. Its quota is then not that provider's. */
  baseProvider: z.string().nullable(),
  model: z.string().nullable(),
  modeId: z.string().nullable(),
  thinkingOptionId: z.string().nullable(),
  options: z.record(z.string(), z.unknown()),
  pool: z.string(),
  /** From 0, in the order the router would ask them, a mobilized pool first; those that may not work come last. */
  rank: z.number(),
  /** Whether the user's settings let it take the chat. Whether it has quota is for the asker to judge. */
  eligible: z.boolean(),
  blockedReason: PasBlockedReasonSchema.nullable(),
  /** Only while it is `resting`: when it is back (ISO), if ever. */
  nextAvailableAt: z.string().optional(),
  /** As reported, with no number made up. Only those that limit this model. */
  windows: z.array(NormalizedUsageWindowSchema.extend({ durationSeconds: z.number().nullable(), kind: PasWindowKindSchema })),
  shortWindow: PasWindowStateSchema,
  weeklyWindow: PasWindowStateSchema,
  /** "manual" = the source is only read when the user asks. */
  refresh: z.string().nullable(),
  /** `unreported` = Paseo has no usage of this provider at all. */
  status: z.enum([...NormalizedUsageProviderSchema.shape.status.options, "unreported"]),
});
export type PasCandidate = z.infer<typeof PasCandidateSchema>;
