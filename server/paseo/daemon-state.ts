import type { PaseoApi } from "@getpaseo/client";
import { execCommand } from "@getpaseo/plugin/server";
import { BUILTIN_PROVIDERS } from "../../shared/quota-pools.ts";
import type { RouterProfile } from "../../shared/route.ts";
import type { NormalizedUsageProvider } from "../../shared/usage.ts";
import { normalizeUsageReports } from "../usage/normalize.ts";
import { resolvePaseoBin } from "./paseo-bin.ts";

export interface DaemonState {
  profiles: RouterProfile[];
  knownProviders: string[];
  disabledProviders: Set<string>;
  usage: NormalizedUsageProvider[];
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
