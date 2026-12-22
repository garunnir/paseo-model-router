import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { RosterSchema } from "./staff.ts";
import {
  migrateRouterSettingsV1,
  PreviewSnapshotSchema,
  RouterSettingsSchema,
} from "./types.ts";

export * from "./types.ts";

export const routerSettings = defineSettings({
  id: "policy",
  scope: "host",
  version: 2,
  schema: RouterSettingsSchema,
  migrate: (values, fromVersion) => (fromVersion < 2 ? migrateRouterSettingsV1(values) : values),
});

/** Nicknames and portraits; apart from `policy` so resetting the router keeps them. */
export const rosterSettings = defineSettings({
  id: "roster",
  scope: "host",
  version: 1,
  schema: RosterSchema,
});

export const previewRouteRpc = defineRpc({
  name: "router.preview",
  input: z.object({
    refresh: z.boolean().optional(),
  }),
  output: PreviewSnapshotSchema,
});

/** Sends `text` to a running chat and moves it to the profile's provider with it. */
export const sendToStaffRpc = defineRpc({
  name: "staff.send",
  input: z.object({ agentId: z.string(), profileId: z.string(), text: z.string().trim().min(1) }),
  output: z.object({}),
});
