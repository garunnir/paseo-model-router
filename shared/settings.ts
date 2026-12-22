import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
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

export const previewRouteRpc = defineRpc({
  name: "router.preview",
  input: z.object({
    refresh: z.boolean().optional(),
  }),
  output: PreviewSnapshotSchema,
});
