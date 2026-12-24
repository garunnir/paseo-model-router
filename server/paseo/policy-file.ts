// The router's settings documents as saved on disk, for code without a daemon connection.

import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_ROUTER_SETTINGS,
  ROUTER_SETTINGS_VERSION,
  type RouterSettings,
  SavedRouterSettingsSchema,
} from "../../shared/policy.ts";
import { EMPTY_ROSTER, type Roster, ROSTER_VERSION, RosterSchema } from "../../shared/staff/roster.ts";

/** The values of a saved document; undefined = there is no such file, null = it cannot be read or is of another version. */
function savedValues(file: string, version: number): unknown {
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    return saved?.version === version ? (saved.values ?? null) : null;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? undefined : null;
  }
}

/**
 * `settings: null` = a policy file is there but cannot be read: the defaults must not stand in for it, nor for a part of
 * it. A file that is there holds a saved document, so the empty one that means "nothing saved" is not read either.
 */
export function loadSettings(paseoHome: string): { settings: RouterSettings | null; source: string } {
  for (const id of ["model-router", "paseo-model-router"]) {
    const file = path.join(paseoHome, "plugin-settings", id, "policy.json");
    const values = savedValues(file, ROUTER_SETTINGS_VERSION);
    if (values !== undefined) return { settings: SavedRouterSettingsSchema.safeParse(values).data ?? null, source: file };
  }
  return { settings: DEFAULT_ROUTER_SETTINGS, source: "defaults" };
}

/** Null = the file is there but cannot be read. */
export function loadRoster(paseoHome: string): Roster | null {
  const values = savedValues(path.join(paseoHome, "plugin-settings", "model-router", "roster.json"), ROSTER_VERSION);
  return values === undefined ? EMPTY_ROSTER : (RosterSchema.safeParse(values).data ?? null);
}
