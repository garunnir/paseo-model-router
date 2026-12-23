// The router's settings document as saved on disk, for code without a daemon connection.

import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_ROUTER_SETTINGS,
  migrateRouterSettings,
  ROUTER_SETTINGS_VERSION,
  type RouterSettings,
  RouterSettingsSchema,
} from "../../shared/policy.ts";

/** `settings: null` = a policy file is there but cannot be read: the defaults must not stand in for it. */
export function loadSettings(paseoHome: string): { settings: RouterSettings | null; source: string } {
  const candidates = [
    path.join(paseoHome, "plugin-settings", "model-router", "policy.json"),
    path.join(paseoHome, "plugin-settings", "paseo-model-router", "policy.json"),
  ];
  for (const file of candidates) {
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      return { settings: null, source: file };
    }
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const obj = raw as Record<string, unknown>;
      const wrapped = "values" in obj || "version" in obj;
      const values = wrapped ? obj.values : raw;
      const version = wrapped ? obj.version : 1;
      const known = typeof version === "number" && Number.isInteger(version) && version >= 1 && version <= ROUTER_SETTINGS_VERSION;
      if (!known || !values || typeof values !== "object" || Array.isArray(values)) {
        return { settings: null, source: file };
      }
      const parsed = RouterSettingsSchema.safeParse(migrateRouterSettings(values, version));
      if (parsed.success) {
        return { settings: parsed.data, source: file };
      }
    }
    return { settings: null, source: file };
  }
  return { settings: DEFAULT_ROUTER_SETTINGS, source: "defaults" };
}
