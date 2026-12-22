// Paseo's own config.json as saved on disk, for code without a daemon connection or ahead of it.

import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RouterProfile } from "../../shared/route.ts";

export const PASEO_HOME = process.env.PASEO_HOME?.trim() || path.join(os.homedir(), ".paseo");
export const CONFIG_NAME = "config.json";

export interface PaseoConfig {
  profiles: RouterProfile[];
  /** Lower case. */
  disabledProviders: Set<string>;
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const textOrNull = (value: unknown) => (typeof value === "string" ? value : null);

function toProfile(raw: unknown): RouterProfile[] {
  const { id, name, provider, model, modeId, thinkingOptionId, options, notes } = asRecord(raw);
  if (typeof id !== "string" || typeof provider !== "string") return [];
  return [
    {
      id,
      name: textOrNull(name) ?? id,
      provider,
      model: textOrNull(model),
      modeId: textOrNull(modeId),
      thinkingOptionId: textOrNull(thinkingOptionId),
      options: options && typeof options === "object" && !Array.isArray(options) ? asRecord(options) : undefined,
      notes: textOrNull(notes),
    },
  ];
}

/** Null while the file is being written, broken or missing. */
export function readConfigFile(paseoHome: string = PASEO_HOME): PaseoConfig | null {
  let config: Record<string, unknown>;
  try {
    config = asRecord(JSON.parse(readFileSync(path.join(paseoHome, CONFIG_NAME), "utf8")));
  } catch {
    return null;
  }
  const { agentProfiles } = asRecord(config.daemon);
  const providers = Object.entries(asRecord(asRecord(config.agents).providers));
  return {
    profiles: (Array.isArray(agentProfiles) ? agentProfiles : []).flatMap(toProfile),
    disabledProviders: new Set(providers.filter(([, entry]) => asRecord(entry).enabled === false).map(([id]) => id.toLowerCase())),
  };
}
