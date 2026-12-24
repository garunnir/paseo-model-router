// Everything the client and the server say to each other: settings documents, RPCs, subscriptions.

import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { MemoryEntrySchema, UserChangeSchema } from "./memory.ts";
import { CategorySchema, ROUTER_SETTINGS_VERSION, RouterSettingsSchema } from "./policy.ts";
import { PreviewSnapshotSchema } from "./route.ts";
import { SpendReportSchema } from "./spend.ts";
import { MonthRecordSchema } from "./staff/award.ts";
import { ROSTER_VERSION, RosterSchema } from "./staff/roster.ts";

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

/** Gives a chat at rest another category and reopens it. `refused`: nothing changed, `reason` tells the user why. */
export const setCategoryRpc = defineRpc({
  name: "category.set",
  input: z.object({ agentId: z.string().min(1), category: CategorySchema }),
  output: z.object({ status: z.enum(["set", "refused"]), reason: z.string().optional() }),
});

/** Every entry of the standing memory, and the projects one may be for. Fails when the memory file cannot be read. */
export const memoryListRpc = defineRpc({
  name: "memory.list",
  input: z.object({}),
  output: z.object({ entries: z.array(MemoryEntrySchema), projects: z.array(z.string()) }),
});

/** One change by the user. `row`: the timeline row it was pressed in, which is then shown again as things are now. */
export const memoryChangeRpc = defineRpc({
  name: "memory.change",
  input: z.object({
    change: UserChangeSchema,
    row: z.object({ agentId: z.string().min(1), rowId: z.string().min(1), text: z.string() }).optional(),
  }),
  /** `refused`: nothing changed, `reason` tells the user why. */
  output: z.object({ status: z.enum(["done", "refused"]), reason: z.string().optional() }),
});

/** Says that the standing memory was changed, by a session or on another screen. */
export const memoryChangedSubscription = defineSubscription({ name: "memory.changed", input: z.object({}), event: z.object({}) });

/** Sends `text` to a running chat and moves it to the profile's provider with it. */
export const sendToStaffRpc = defineRpc({
  name: "staff.send",
  input: z.object({ agentId: z.string(), profileId: z.string(), text: z.string().trim().min(1), messageId: z.string().min(1) }),
  /** `queued`: waits for the running turn to end. `refused`: the daemon answered no; a thrown error leaves it open. */
  output: z.object({ status: z.enum(["sent", "queued", "refused"]), error: z.string().optional() }),
});
