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

export async function fetchUsage(paseo: PaseoApi, refreshUsage: boolean): Promise<NormalizedUsageProvider[]> {
  let usage: NormalizedUsageProvider[] = [];
  if (refreshUsage) {
    try {
      const res = await outside().run(outside().paseoBin, ["usage", "--json", "--refresh"], {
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

  return usage;
}

export async function fetchDaemonState(paseo: PaseoApi, refreshUsage: boolean = false): Promise<DaemonState> {
  return { ...(await fetchDaemonConfig(paseo)), usage: await fetchUsage(paseo, refreshUsage) };
}
