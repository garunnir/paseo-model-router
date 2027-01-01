import type { PaseoApi } from "@getpaseo/client";
import { BUILTIN_PROVIDERS } from "../../shared/quota-pools.ts";
import type { RouterProfile } from "../../shared/route.ts";
import type { NormalizedUsageProvider } from "../../shared/usage.ts";
import { normalizeUsageReports } from "../usage/normalize.ts";
import { outside } from "../outside.ts";

export interface DaemonConfig {
  profiles: RouterProfile[];
  knownProviders: string[];
  /** In lower case. */
  disabledProviders: Set<string>;
}
export interface DaemonState extends DaemonConfig {
  usage: NormalizedUsageProvider[];
}

/** What Paseo's config says, which is at hand at once; the usage can take long. */
export async function fetchDaemonConfig(paseo: PaseoApi): Promise<DaemonConfig> {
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
  const providerSet = new Set<string>(BUILTIN_PROVIDERS);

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

  return { profiles, knownProviders: Array.from(providerSet).sort(), disabledProviders };
}

export interface UsageReading {
  usage: NormalizedUsageProvider[];
  /** The providers were asked anew for it, else these are the daemon's last figures. */
  refreshed: boolean;
}

/** Codex alone was seen to take over 9 seconds. */
export const REFRESH_TIMEOUT_MS = 45_000;

let refreshing: Promise<NormalizedUsageProvider[]> | undefined;
/** Asks every provider anew, which takes seconds: who asks meanwhile gets the same answer. Empty = it failed. */
function refreshedUsage(): Promise<NormalizedUsageProvider[]> {
  refreshing ??= outside().run(outside().paseoBin, ["usage", "--json", "--refresh"], { timeout: REFRESH_TIMEOUT_MS })
    .then(({ stdout }) => (stdout.trim().startsWith("[") ? normalizeUsageReports(JSON.parse(stdout)) : []))
    .catch(() => [])
    .finally(() => { refreshing = undefined; });
  return refreshing;
}

/** Rejects when the daemon does not say. A refresh that failed is answered with the daemon's last figures. */
export async function readUsage(paseo: PaseoApi, refresh: boolean): Promise<UsageReading> {
  const usage = refresh ? await refreshedUsage() : [];
  if (usage.length > 0) return { usage, refreshed: true };
  return { usage: normalizeUsageReports(await paseo.providers.listUsage()), refreshed: false };
}

/** The same for those who go on without: empty when the daemon does not say. */
export function usageOrNone(reading: Promise<UsageReading>): Promise<NormalizedUsageProvider[]> {
  return reading.then(({ usage }) => usage, (err) => {
    console.error("[model-router] failed to read provider usage:", err);
    return [];
  });
}

export async function fetchDaemonState(paseo: PaseoApi, refreshUsage: boolean = false): Promise<DaemonState> {
  return { ...(await fetchDaemonConfig(paseo)), usage: await usageOrNone(readUsage(paseo, refreshUsage)) };
}
