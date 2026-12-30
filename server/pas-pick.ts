// Called by the resident assistant through the host API. The CLI remains standalone.
import type { PaseoApi } from "@getpaseo/client";
import { toAnswer } from "../shared/route.ts";
import { loadSettings } from "./paseo/policy-file.ts";
import { selectModels } from "./routing/select-models.ts";
import { loadUrgent } from "./urgent/urgent-store.ts";
import { normalizeUsageReports } from "./usage/normalize.ts";

export async function pickAssistant(paseo: PaseoApi, home: string) {
  const { settings } = loadSettings(home);
  if (!settings) throw new Error("Router policy unavailable");
  const [{config}, reports, urgent] = await Promise.all([paseo.config.get(), paseo.providers.listUsage(), loadUrgent(home)]);
  const disabledProviders = Object.entries(config.providers ?? {}).filter(([,v]) => v?.enabled === false).map(([k]) => k.toLowerCase());
  const profiles = (config.agentProfiles ?? []).map(p => ({...p,model:p.model ?? null, modeId:p.modeId ?? null, thinkingOptionId:p.thinkingOptionId ?? null}));
  const { picks,warnings } = toAnswer(selectModels({
    profiles, disabledProviders, usage:normalizeUsageReports(reports), settings,
    category:"orche", role:"primary", count:1, urgentPool:urgent.activePoolKey,
  }));
  return {pick:picks[0] ?? null,warnings};
}
