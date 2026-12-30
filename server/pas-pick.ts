// Called by the resident assistant through the host API. The CLI remains standalone.
import type { PaseoApi } from "@getpaseo/client";
import { toAnswer } from "../shared/route.ts";
import { loadSettings } from "./paseo/policy-file.ts";
import { modelFamily } from "./routing/provider-traits.ts";
import { selectModels } from "./routing/select-models.ts";
import { loadUrgent } from "./urgent/urgent-store.ts";
import { normalizeUsageReports } from "./usage/normalize.ts";

/** What every pick here is chosen from. The policy is read after the waits, so the answer is of the one saved then. */
async function routerState(paseo: PaseoApi, home: string) {
  const [{config}, reports, urgent] = await Promise.all([paseo.config.get(), paseo.providers.listUsage(), loadUrgent(home)]);
  const { settings } = loadSettings(home);
  if (!settings) throw new Error("Router policy unavailable");
  const disabledProviders = Object.entries(config.providers ?? {}).filter(([,v]) => v?.enabled === false).map(([k]) => k.toLowerCase());
  const profiles = (config.agentProfiles ?? []).map(p => ({...p,model:p.model ?? null, modeId:p.modeId ?? null, thinkingOptionId:p.thinkingOptionId ?? null}));
  return { profiles, disabledProviders, usage: normalizeUsageReports(reports), settings, urgentPool: urgent.activePoolKey };
}

export async function pickAssistant(paseo: PaseoApi, home: string) {
  const { picks,warnings } = toAnswer(selectModels({ ...(await routerState(paseo, home)), category:"orche", role:"primary", count:1 }));
  return {pick:picks[0] ?? null,warnings};
}

/**
 * Who reviews what `reviewOf` (`provider/model`) made, as `pick_model` answers for an advisor that only reads. `independent` = of
 * another model family than the maker; null = nobody can be started.
 */
export async function pasPickReviewer(paseo: PaseoApi, home: string, reviewOf: string) {
  const slash = reviewOf.indexOf("/");
  const author = slash < 0 ? { provider: "", model: reviewOf } : { provider: reviewOf.slice(0, slash), model: reviewOf.slice(slash + 1) };
  const [pick] = selectModels({ ...(await routerState(paseo, home)), category: "dev", role: "advisor", author, readOnly: true, count: 1 }).picks;
  if (!pick?.model) return null;
  const { provider, model, modeId, thinkingOptionId, options = {} } = pick;
  // A session that only reads is not told to accept by itself what it asks (OpenCode), as in `pick_model`.
  const { auto_accept: _, ...features } = options;
  const settings = {
    ...(modeId === null ? {} : { modeId }),
    ...(thinkingOptionId === null ? {} : { thinkingOptionId }),
    ...(Object.keys(features).length > 0 ? { features } : {}),
  };
  return {
    launch: { provider: `${provider}/${model}`, settings, labels: { mr: "dev:reviewer" } },
    independent: modelFamily(provider, model) !== modelFamily(author.provider, author.model),
  };
}
