// Called by the resident assistant through the host API. The CLI remains standalone.
import type { PaseoApi } from "@getpaseo/client";
import { quotaPoolKey } from "../shared/quota-pools.ts";
import { type RoutePick, toAnswer } from "../shared/route.ts";
import { labeledReadOnly, sessionCategory } from "../shared/session-category.ts";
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

/** `provider/model` in its two parts; a bare model has provider "". */
function parts(of: string) {
  const slash = of.indexOf("/");
  return slash < 0 ? { provider: "", model: of } : { provider: of.slice(0, slash), model: of.slice(slash + 1) };
}

function launchOf({ provider, model, modeId, thinkingOptionId, options = {} }: RoutePick, labels: Record<string, string>, readOnly: boolean) {
  // A session that only reads is not told to accept by itself what it asks (OpenCode), as in `pick_model`.
  const { auto_accept, ...rest } = options;
  const features = readOnly || auto_accept === undefined ? rest : options;
  const settings = {
    ...(modeId === null ? {} : { modeId }),
    ...(thinkingOptionId === null ? {} : { thinkingOptionId }),
    ...(Object.keys(features).length > 0 ? { features } : {}),
  };
  return { provider: `${provider}/${model}`, settings, labels };
}

/**
 * Who reviews what `reviewOf` (`provider/model`) made, as `pick_model` answers for an advisor that only reads. `independent` = of
 * another model family than the maker; null = nobody can be started.
 */
export async function pasPickReviewer(paseo: PaseoApi, home: string, reviewOf: string) {
  const author = parts(reviewOf);
  const [pick] = selectModels({ ...(await routerState(paseo, home)), category: "dev", role: "advisor", author, readOnly: true, count: 1 }).picks;
  if (!pick?.model) return null;
  return {
    launch: launchOf(pick, { mr: "dev:reviewer" }, true),
    independent: modelFamily(pick.provider, pick.model) !== modelFamily(author.provider, author.model),
  };
}

/**
 * Who goes on with the work of a session whose provider has no quota left: somebody of the category and kind its labels name,
 * which the new session keeps. `spent` = the models (`provider/model`) that refused this work; nobody of their quota pools is
 * taken, whatever the usage says, nor anybody at the floor. `reviewOf` = the work is a review of what this model made, so only
 * another model family will do. Null = nobody.
 */
export async function pasPickFallback(paseo: PaseoApi, home: string, { labels, spent, reviewOf }: { labels: Record<string, string>; spent: string[]; reviewOf?: string }) {
  const state = await routerState(paseo, home);
  const pools = new Set(spent.map(parts).map(({ provider, model }) => quotaPoolKey(provider, model)));
  const readOnly = labeledReadOnly({ labels });
  const author = reviewOf === undefined ? undefined : parts(reviewOf);
  const pick = selectModels({
    // Every candidate: the conditions below may turn down any number of the first ones.
    ...state, category: sessionCategory({ labels }), role: readOnly ? "advisor" : "primary", author, readOnly, count: Math.max(1, state.profiles.length),
  }).picks.find(({ provider, model, modeId, emergencyFallback }) =>
    model && !emergencyFallback && !pools.has(quotaPoolKey(provider, model)) &&
    // Work that only reads never moves to a mode that writes.
    (!readOnly || modeId === "plan") && (!author || modelFamily(provider, model) !== modelFamily(author.provider, author.model)));
  return pick ? launchOf(pick, labels, readOnly) : null;
}
