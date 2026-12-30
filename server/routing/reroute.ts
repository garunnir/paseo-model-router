// Whether a session has to leave its model, and for which one.

import { CATEGORIES, type Category, type RouterSettings } from "../../shared/policy.ts";
import { quotaPoolKey } from "../../shared/quota-pools.ts";
import type { RoutePick, RouterProfile } from "../../shared/route.ts";
import { staffKey } from "../../shared/staff/staff-key.ts";
import type { NormalizedUsageProvider } from "../../shared/usage.ts";
import { isSameModel, type Unusable } from "../../shared/verdict.ts";
import { matchQuotaWindows } from "../usage/remaining.ts";
import { canAsk, modeToHold } from "../work/hold.ts";
import { resolveEffectiveRules, unusableModel } from "./profile-rows.ts";
import { evaluateQuotaThreshold } from "./quota-floors.ts";
import { selectModels } from "./select-models.ts";

export interface PlanRerouteInput {
  profiles: readonly RouterProfile[];
  disabledProviders?: ReadonlySet<string> | readonly string[];
  usage: readonly NormalizedUsageProvider[];
  settings: RouterSettings;
  provider: string;
  model: string | null | undefined;
  /** Whether the quota floor is a reason to leave the model. That nobody may work with it always is. */
  floor: boolean;
  /** For want of quota alone: true for mid-session handover (must leave the exhausted quota pool). */
  requireOtherPool: boolean;
  /** The pools that have just refused this chat for want of quota, whatever the usage says: its own is left like one at the
   * floor, and none of them takes it over. */
  refusedPools?: ReadonlySet<string>;
  /** True when the caller requires an explicit model ID (e.g. Paseo SDK `provider/model`). */
  requireModel?: boolean;
  readOnly?: boolean;
  /** The session asks before it writes and has to go on asking: a target gets the mode that does, and one without is passed over. */
  asks?: boolean;
  /** Nobody is known to answer what the session asks. */
  unattended?: boolean;
  /** "orche" when the session being moved is the user's own chat. Default: what the model being left is there for. */
  category?: Category;
  urgentPool?: string | null;
  nowMs?: number;
}

/** Why the model has to be left; `summary` = in a few words, for agents and for the record. */
export interface RerouteCause {
  kind: Unusable | QuotaCause;
  summary: string;
}
/** `limit-hit`: the provider refused a turn, though the usage names no floor. */
type QuotaCause = "at-floor" | "limit-hit";
export const isQuotaCause = (kind: RerouteCause["kind"]): kind is QuotaCause => kind === "at-floor" || kind === "limit-hit";

const UNUSABLE_SUMMARY: Record<Unusable, string> = {
  off: "switched off in Model Router",
  "provider-disabled": "provider disabled in Paseo",
  "provider-blocked": "provider blocked in Model Router",
};

export type ReroutePlan =
  | { kind: "ok" }
  | { kind: "no-target"; cause: RerouteCause }
  | { kind: "move"; target: RoutePick; cause: RerouteCause };

/** Nobody says what an agent is created for: development when its model does that, else the category it is switched on in. */
function categoryOf({ profiles, settings, provider, model }: PlanRerouteInput): Category {
  const own = { provider, model: model ?? null };
  const serves = (category: Category) =>
    resolveEffectiveRules(category, profiles, settings).some(({ profile, rule }) => rule.enabled && isSameModel(profile, own));
  return CATEGORIES.find(serves) ?? "dev";
}

function causeOf(input: PlanRerouteInput): RerouteCause | null {
  const { provider, settings } = input;
  const model = input.model ?? null;
  const disabled = new Set(Array.from(input.disabledProviders ?? []).map((id) => id.toLowerCase()));
  const kind = unusableModel({ provider, model }, input.profiles, disabled, settings);
  if (kind) return { kind, summary: UNUSABLE_SUMMARY[kind] };
  if (!input.floor) return null;
  const id = provider.toLowerCase();
  const violation = evaluateQuotaThreshold(matchQuotaWindows(id, model, input.usage, input.nowMs), id, model, settings);
  if (violation) return { kind: "at-floor", summary: violation.summary };
  return input.refusedPools?.has(quotaPoolKey(id, model)) ? { kind: "limit-hit", summary: "usage limit reached" } : null;
}

/** Pure reroute decision shared by the guard at creation, the moves of a chat and what the composer puts on by itself. */
export function planReroute(input: PlanRerouteInput): ReroutePlan {
  const reqProvider = input.provider.toLowerCase();
  const reqModel = input.model ?? null;
  const cause = causeOf(input);
  if (!cause) return { kind: "ok" };

  const decision = selectModels({
    profiles: input.profiles,
    disabledProviders: input.disabledProviders,
    usage: input.usage,
    settings: input.settings,
    category: input.category ?? categoryOf(input),
    // Every candidate: the conditions below may turn down any number of the first ones.
    count: input.profiles.length,
    callerProvider: input.provider,
    callerModel: reqModel,
    readOnly: input.readOnly,
    unattended: input.unattended,
    urgentPool: input.urgentPool,
    nowMs: input.nowMs,
  });

  const currentPool = quotaPoolKey(reqProvider, reqModel);
  const takers = decision.picks.filter((p) => {
    if (p.emergencyFallback) return false;
    if (input.requireModel && !p.model) return false;
    // Never silently escalate a read-only (`plan`) session into a writable mode on automatic reroute.
    if (decision.readOnly && p.modeId !== "plan") return false;
    if (input.asks && !canAsk(p.provider)) return false;
    const pool = quotaPoolKey(p.provider, p.model);
    if (input.refusedPools?.has(pool)) return false;
    if (isQuotaCause(cause.kind) && input.requireOtherPool) return pool !== currentPool;
    return !isSameModel(p, { provider: reqProvider, model: reqModel });
  });
  // The same employee on another provider before anybody else.
  const employee = staffKey(reqModel);
  const target = takers.find((p) => employee !== null && staffKey(p.model) === employee) ?? takers[0];

  if (!target) return { kind: "no-target", cause };
  const modeId = (input.asks && modeToHold(target.provider, target.modeId)) || target.modeId;
  return { kind: "move", target: { ...target, modeId }, cause };
}
