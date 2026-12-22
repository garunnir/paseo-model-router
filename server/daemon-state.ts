import { execCommand, type PluginSettings } from "@getpaseo/plugin/server";
import type { PaseoApi } from "@getpaseo/client";
import type { output, ZodType } from "zod";
import {
  type NormalizedUsageProvider,
  type RouterProfile,
} from "../shared/settings.ts";
import { normalizeUsageReports } from "./usage-matcher.ts";

export interface DaemonState {
  profiles: RouterProfile[];
  knownProviders: string[];
  disabledProviders: Set<string>;
  usage: NormalizedUsageProvider[];
}

export interface SettingsCache<Values> {
  /** Returns null if settings cannot be read (fail closed: hooks with side effects and pick_model). */
  readReady(): Promise<Values | null>;
  /** Falls back to defaults for read-only views. */
  readOrDefault(): Promise<Values>;
  stop(): void;
}

export function createSettingsCache<Schema extends ZodType>(
  store: PluginSettings<Schema>,
  fallback: output<Schema>,
): SettingsCache<output<Schema>> {
  let cached: output<Schema> | null = null;

  const stop = store.subscribe((state) => {
    cached = state.status === "ready" ? state.values : null;
  });

  async function readReady(): Promise<output<Schema> | null> {
    if (cached) return cached;
    try {
      const state = await store.read();
      if (state.status === "ready") {
        cached = state.values;
        return state.values;
      }
      cached = null;
    } catch (err) {
      cached = null;
      console.error("[model-router] failed to read settings:", err);
    }
    return null;
  }

  async function readOrDefault(): Promise<output<Schema>> {
    return (await readReady()) ?? fallback;
  }

  return { readReady, readOrDefault, stop };
}

export function resolvePaseoBin(): string {
  if (process.env.PASEO_BIN && process.env.PASEO_BIN.trim().length > 0) {
    return process.env.PASEO_BIN.trim();
  }
  return process.platform === "win32" ? "Z:\\Work\\paseo\\resources\\bin\\paseo.cmd" : "paseo";
}

export async function fetchDaemonState(
  paseo: PaseoApi,
  refreshUsage: boolean = false,
): Promise<DaemonState> {
  const [configResp, availResp] = await Promise.all([
    paseo.config.get(),
    paseo.providers.listAvailable().catch(() => null),
  ]);

  const cfg = configResp.config;
  const profiles: RouterProfile[] = (cfg.agentProfiles ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    provider: p.provider,
    model: p.model ?? null,
    modeId: p.modeId ?? null,
    thinkingOptionId: p.thinkingOptionId ?? null,
    options: p.options,
    notes: p.notes ?? null,
  }));

  const disabledProviders = new Set<string>();
  const providerSet = new Set<string>(["antigravity", "claude", "codex", "opencode"]);

  for (const [provId, provCfg] of Object.entries(cfg.providers ?? {})) {
    providerSet.add(provId);
    if (provCfg && provCfg.enabled === false) {
      disabledProviders.add(provId.toLowerCase());
    }
  }
  for (const p of profiles) providerSet.add(p.provider);
  if (availResp && Array.isArray((availResp as { providers?: unknown[] }).providers)) {
    for (const item of (availResp as { providers: Array<{ id?: string; provider?: string }> }).providers) {
      const id = item.id ?? item.provider;
      if (id) providerSet.add(id);
    }
  }

  let usage: NormalizedUsageProvider[] = [];
  if (refreshUsage) {
    try {
      const res = await execCommand(resolvePaseoBin(), ["usage", "--json", "--refresh"], {
        timeout: 15_000,
      });
      if (res.stdout.trim().startsWith("[")) {
        usage = normalizeUsageReports(JSON.parse(res.stdout));
      }
    } catch {
      // Fall back to daemon cached usage below.
    }
  }

  if (usage.length === 0) {
    try {
      const usageResp = await paseo.providers.listUsage();
      usage = normalizeUsageReports(usageResp);
    } catch (err) {
      console.error("[model-router] failed to read provider usage:", err);
    }
  }

  return {
    profiles,
    knownProviders: Array.from(providerSet).sort(),
    disabledProviders,
    usage,
  };
}
