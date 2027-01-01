// Everything the client and the server say to each other: settings documents, RPCs, subscriptions.

import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { LaunchSchema, PasCandidateSchema } from "./for-plugins.ts";
import { CategorySchema, ROUTER_SETTINGS_VERSION, RouterSettingsSchema } from "./policy.ts";
import { PreviewSnapshotSchema } from "./route.ts";
import { SpendReportSchema } from "./spend.ts";
import { MonthRecordSchema } from "./staff/award.ts";
import { ROSTER_VERSION, RosterSchema } from "./staff/roster.ts";
import { UrgentStateSchema } from "./urgent.ts";
import { NormalizedUsageProviderSchema } from "./usage.ts";

export const staffRecordRpc = defineRpc({
  name: "staff.record",
  input: z.object({}),
  /** Oldest month first. `unreadable`: file names left out. */
  output: z.object({ months: z.array(MonthRecordSchema), unreadable: z.array(z.string()) }),
});

/** What the employees' models have cost, where that is counted. Fails when a provider's count cannot be read. */
export const staffSpendRpc = defineRpc({ name: "staff.spend", input: z.object({}), output: SpendReportSchema });

export const routerSettings = defineSettings({
  id: "policy",
  scope: "host",
  version: ROUTER_SETTINGS_VERSION,
  schema: RouterSettingsSchema,
});

/** Nicknames and portraits; apart from `policy` so resetting the router keeps them. */
export const rosterSettings = defineSettings({
  id: "roster",
  scope: "host",
  version: ROSTER_VERSION,
  schema: RosterSchema,
});

export const previewRouteRpc = defineRpc({
  name: "router.preview",
  input: z.object({
    refresh: z.boolean().optional(),
  }),
  output: PreviewSnapshotSchema,
});

/** The models the pickers are limited to, at once and on every change; null = everything is shown. */
export const pickerModelsSubscription = defineSubscription({
  name: "picker.models",
  input: z.object({}),
  event: z.object({ models: z.array(z.object({ provider: z.string(), model: z.string().nullable() })).nullable() }),
});

/** Says that Paseo's config was written, so profiles and providers may have changed. */
export const configWrittenSubscription = defineSubscription({ name: "config.written", input: z.object({}), event: z.object({}) });

/** Mobilizes a quota pool, or none (null). `expectedRevision` = `urgentRevision` of the state the user saw. `urgent` = the state after it. */
export const setUrgentRpc = defineRpc({
  name: "urgent.set",
  input: z.object({ activePoolKey: z.string().min(1).nullable(), expectedRevision: z.string() }),
  output: z.object({ status: z.enum(["set", "conflict", "refused"]), urgent: UrgentStateSchema, reason: z.string().optional() }),
});

/** Says that a pool was mobilized or no longer is, by whomever. */
export const urgentChangedSubscription = defineSubscription({ name: "urgent.changed", input: z.object({}), event: z.object({}) });

/** Gives a chat at rest another category and reopens it. `refused`: nothing changed, `reason` tells the user why. */
export const setCategoryRpc = defineRpc({
  name: "category.set",
  input: z.object({ agentId: z.string().min(1), category: CategorySchema }),
  output: z.object({ status: z.enum(["set", "refused"]), reason: z.string().optional() }),
});


/** Sends `text` to a running chat and moves it to the profile's provider with it. */
export const sendToStaffRpc = defineRpc({
  name: "staff.send",
  input: z.object({ agentId: z.string(), profileId: z.string(), text: z.string().trim().min(1), messageId: z.string().min(1) }),
  /** `queued`: waits for the running turn to end. `refused`: the daemon answered no; a thrown error leaves it open. */
  output: z.object({ status: z.enum(["sent", "queued", "refused"]), error: z.string().optional() }),
});

// For other plugins, by `DaemonClient.invokePluginRpc("model-router", name, input)`: do not rename. An error (no policy, no
// config, no usage to be read) rejects; an empty answer means that nobody will do. `refresh` = have the providers asked anew.
const refresh = z.boolean().optional();
/** Only where nobody is picked and somebody who would do only rests by schedule: when the first of them is back (ISO). */
const nextAvailableAt = z.string().optional();

/** The model for the resident assistant's own chat. `warnings` say why there is none. */
export const pickAssistantRpc = defineRpc({
  name: "pick.assistant",
  input: z.object({ refresh }),
  output: z.object({ launch: LaunchSchema.nullable(), warnings: z.array(z.string()), nextAvailableAt }),
});

/** Who reviews what `reviewOf` (`provider/model`) made, read-only. `independent` = of another model family than the maker. */
export const pickReviewerRpc = defineRpc({
  name: "pick.reviewer",
  input: z.object({ reviewOf: z.string().min(1), refresh }),
  output: z.object({ launch: LaunchSchema.nullable(), independent: z.boolean(), nextAvailableAt }),
});

/** Who goes on with work whose models (`spent`, as `provider/model`) refused it. `labels` = those of its session, which the new one keeps. `reviewOf` = it reviews what this model made. */
export const pickFallbackRpc = defineRpc({
  name: "pick.fallback",
  input: z.object({ labels: z.record(z.string(), z.string()), spent: z.array(z.string().min(1)), reviewOf: z.string().min(1).optional(), refresh }),
  output: z.object({ launch: LaunchSchema.nullable(), nextAvailableAt }),
});

/** Every profile for the resident assistant's chat in the router's order, with its quota as reported. */
export const pickCandidatesRpc = defineRpc({
  name: "pick.candidates",
  input: z.object({ refresh }),
  output: z.object({ candidates: z.array(PasCandidateSchema) }),
});

/** The models for a development chat that opens with a draft, best first: the next one is for when a session cannot be made with the one before. */
export const pickDraftRpc = defineRpc({
  name: "pick.draft",
  input: z.object({ refresh }),
  output: z.object({ launches: z.array(LaunchSchema), warnings: z.array(z.string()), nextAvailableAt }),
});

/** The usage of every provider, at most 10 s old. `refreshed` = the providers were asked anew for it; false after `refresh: true` = that failed, and these are Paseo's last figures. */
export const readUsageRpc = defineRpc({
  name: "usage.read",
  input: z.object({ refresh }),
  output: z.object({ refreshed: z.boolean(), providers: z.array(NormalizedUsageProviderSchema) }),
});
