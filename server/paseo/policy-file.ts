// The router's settings document as saved on disk, for code without a daemon connection.

import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_ROUTER_SETTINGS,
  ROUTER_SETTINGS_VERSION,
  type RouterSettings,
  SavedRouterSettingsSchema,
} from "../../shared/policy.ts";

/**
 * `settings: null` = a policy file is there but cannot be read: the defaults must not stand in for it, nor for a part of
 * it. A file that is there holds a saved document, so the empty one that means "nothing saved" is not read either.
 */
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
      const parsed = obj.version === ROUTER_SETTINGS_VERSION ? SavedRouterSettingsSchema.safeParse(obj.values) : null;
      if (parsed?.success) {
        return { settings: parsed.data, source: file };
      }
    }
    return { settings: null, source: file };
  }
  return { settings: DEFAULT_ROUTER_SETTINGS, source: "defaults" };
}
