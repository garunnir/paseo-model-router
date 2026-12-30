// Called by the resident assistant through the host API. The CLI remains standalone.
import type { PaseoApi } from "@getpaseo/client";
import { quotaPoolKey, selectWindowsForPool } from "../shared/quota-pools.ts";
import { type RoutePick, toAnswer } from "../shared/route.ts";
import { labeledReadOnly, sessionCategory } from "../shared/session-category.ts";
import type { NormalizedUsageProvider, NormalizedUsageWindow } from "../shared/usage.ts";
import { loadSettings } from "./paseo/policy-file.ts";
import { evaluateProfiles } from "./routing/profile-rows.ts";
import { modelFamily } from "./routing/provider-traits.ts";
import { selectModels } from "./routing/select-models.ts";
import { loadUrgent } from "./urgent/urgent-store.ts";
import { normalizeUsageReports } from "./usage/normalize.ts";
import { matchQuotaPool } from "./usage/remaining.ts";

/** What every pick here is chosen from. The policy is read after the waits, so the answer is of the one saved then. */
async function routerState(paseo: PaseoApi, home: string, usage?: unknown) {
  const [{config}, reports, urgent] = await Promise.all([paseo.config.get(), usage ?? paseo.providers.listUsage(), loadUrgent(home)]);
  const { settings } = loadSettings(home);
  if (!settings) throw new Error("Router policy unavailable");
  const disabledProviders = Object.entries(config.providers ?? {}).filter(([,v]) => v?.enabled === false).map(([k]) => k.toLowerCase());
  const profiles = (config.agentProfiles ?? []).map(p => ({...p,model:p.model ?? null, modeId:p.modeId ?? null, thinkingOptionId:p.thinkingOptionId ?? null}));
  /** The provider a user-made one is built on; null for Paseo's own. */
  const baseOf = (provider: string) => (config.providers?.[provider] as { extends?: string } | undefined)?.extends ?? null;
  return { profiles, disabledProviders, usage: normalizeUsageReports(reports), settings, urgentPool: urgent.activePoolKey, baseOf };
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

/** `unknown` = Paseo does not say how long it is, as for some of Codex: never proof of a short or a weekly one. */
export type PasWindowKind = "short" | "weekly" | "unknown";
/**
 * What is known of a kind of window. `observed` = there is a number. `disabled` = the provider has switched it off for now.
 * `unobserved` = it is there without a number. `none` = the provider was heard and has no such window. `unknown` = nothing can be said.
 */
export type PasWindowState = "observed" | "disabled" | "unobserved" | "none" | "unknown";
/** Why the user's settings keep a profile from the assistant's chat. The quota is never a reason here. */
export type PasBlockedReason = "provider-blocked" | "provider-disabled" | "off" | "no-model" | "same-model-listed-before";

export interface PasCandidate {
  /** When the usage was read; null = never. */
  observedAt: string | null;
  profileId: string;
  name: string;
  provider: string;
  /** For a provider the user has made: what it is built on. Its quota is then not that provider's. */
  baseProvider: string | null;
  model: string | null;
  modeId: string | null;
  thinkingOptionId: string | null;
  options: Record<string, unknown>;
  pool: string;
  /** From 0, in the order the router would ask them, a mobilized pool first; those that may not work come last. */
  rank: number;
  /** Whether the user's settings let it take the chat. Whether it has quota is for the asker to judge. */
  eligible: boolean;
  blockedReason: PasBlockedReason | null;
  /** As reported, with no number made up. Only those that limit this model. */
  windows: (NormalizedUsageWindow & { durationSeconds: number | null; kind: PasWindowKind })[];
  shortWindow: PasWindowState;
  weeklyWindow: PasWindowState;
  /** "manual" = the source is only read when the user asks. */
  refresh: string | null;
  /** `unreported` = Paseo has no usage of this provider at all. */
  status: NormalizedUsageProvider["status"] | "unreported";
}

const DAY_SECONDS = 86_400;
function windowKind({ id, label, durationSeconds }: NormalizedUsageWindow): PasWindowKind {
  if (typeof durationSeconds === "number") return durationSeconds < DAY_SECONDS ? "short" : "weekly";
  const words = `${id} ${label}`.toLowerCase();
  if (/week|month|\b\d+[ -]?d(?:ays?)?\b/.test(words)) return "weekly";
  return /five.?hour|session|\b\d+[ -]?h(?:ours?)?\b/.test(words) ? "short" : "unknown";
}

function windowState(kind: "short" | "weekly", status: PasCandidate["status"], windows: PasCandidate["windows"]): PasWindowState {
  if (status !== "available") return "unknown";
  const own = windows.filter((window) => window.kind === kind);
  if (own.some(({ remainingPct }) => remainingPct !== null)) return "observed";
  // Antigravity says it in the label alone.
  if (own.some(({ label }) => /disabled/i.test(label))) return "disabled";
  if (own.length > 0) return "unobserved";
  return windows.length === 0 || windows.some((window) => window.kind === "unknown") ? "unknown" : "none";
}

/** Of several accounts the one with the most left, as everywhere in the router. */
function reportFor(pool: string, model: string | null, usage: readonly NormalizedUsageProvider[]): NormalizedUsageProvider | undefined {
  const left = (report: NormalizedUsageProvider) => (report.status === "available" ? (matchQuotaPool(pool, [report], undefined, model).minRemainingPct ?? -1) : -2);
  return usage.filter(({ providerId }) => providerId === pool.split(":")[0]).sort((a, b) => left(b) - left(a))[0];
}

/**
 * Every profile for the resident assistant's chat with the quota as reported, for a caller that decides itself when the chat
 * leaves its model and for whom. The router keeps what the user forbids and the order; floors, reserves and what an unknown
 * usage means are the caller's. `usage` = reports read by the caller (`paseo usage --json --refresh`), else those at hand.
 */
export async function readPasCandidates(paseo: PaseoApi, home: string, { usage }: { usage?: unknown } = {}): Promise<PasCandidate[]> {
  const { baseOf, ...state } = await routerState(paseo, home, usage);
  const { picks } = selectModels({ ...state, category: "orche", role: "primary", ignoreQuota: true, count: Math.max(1, state.profiles.length) });
  const places = new Map(picks.filter(({ model }) => model).map(({ profileId }, at) => [profileId, at]));
  const rows = evaluateProfiles("orche", state.profiles, new Set(state.disabledProviders), state.usage, state.settings);
  // `orche` goes on with development profiles, so one is off only when it is off in both.
  const allowed = new Set(evaluateProfiles("dev", state.profiles, new Set(state.disabledProviders), state.usage, state.settings).filter(({ verdict }) => verdict !== "off").map(({ profile }) => profile.id));
  return rows
    .map(({ profile, verdict }): Omit<PasCandidate, "rank"> => {
      const { id: profileId, name, provider, model, modeId, thinkingOptionId, options = {} } = profile;
      const blockedReason = (): PasBlockedReason | null => {
        if (places.has(profileId)) return null;
        if (verdict === "provider-blocked" || verdict === "provider-disabled") return verdict;
        if (verdict === "off" && !allowed.has(profileId)) return "off";
        return model ? "same-model-listed-before" : "no-model";
      };
      const pool = quotaPoolKey(provider, model);
      const report = reportFor(pool, model, state.usage);
      const status = report?.status ?? "unreported";
      const windows = selectWindowsForPool(pool, report?.windows ?? [], model).map((window) => ({ ...window, durationSeconds: window.durationSeconds ?? null, kind: windowKind(window) }));
      return {
        observedAt: report?.fetchedAt ?? null, profileId, name, provider, baseProvider: baseOf(provider), model, modeId, thinkingOptionId, options, pool,
        eligible: places.has(profileId), blockedReason: blockedReason(),
        windows, shortWindow: windowState("short", status, windows), weeklyWindow: windowState("weekly", status, windows),
        refresh: report?.refresh ?? null, status,
      };
    })
    .sort((a, b) => (places.get(a.profileId) ?? Infinity) - (places.get(b.profileId) ?? Infinity) || 0)
    .map((candidate, rank) => ({ ...candidate, rank }));
}
