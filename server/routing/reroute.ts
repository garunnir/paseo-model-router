// Whether a session has to leave its model, and for which one.

import { CATEGORIES, type Category, type RouterSettings } from "../../shared/policy.ts";
import { quotaPoolKey } from "../../shared/quota-pools.ts";
import type { RoutePick, RouterProfile } from "../../shared/route.ts";
import type { NormalizedUsageProvider } from "../../shared/usage.ts";
import { matchQuotaWindows } from "../usage/remaining.ts";
import { canAsk, modeToHold } from "../work/hold.ts";
import { resolveEffectiveRules } from "./profile-rows.ts";
import { evaluateQuotaThreshold, type QuotaThresholdViolation } from "./quota-floors.ts";
import { selectModels } from "./select-models.ts";

export interface PlanRerouteInput {
  profiles: readonly RouterProfile[];
  disabledProviders?: ReadonlySet<string> | readonly string[];
  usage: readonly NormalizedUsageProvider[];
  settings: RouterSettings;
  provider: string;
  model: string | null | undefined;
  /** True for mid-session handover (must leave the exhausted quota pool). */
  requireOtherPool: boolean;
  /** True when the caller requires an explicit model ID (e.g. Paseo SDK `provider/model`). */
  requireModel?: boolean;
  readOnly?: boolean;
  /** The session asks before it writes and has to go on asking: a target gets the mode that does, and one without is passed over. */
  asks?: boolean;
  /** Nobody is known to answer what the session asks. */
  unattended?: boolean;
  /** "orche" when the session being moved is the user's own chat. Default: what the model being left is there for. */
  category?: Category;
  nowMs?: number;
}

export type ReroutePlan =
  | { kind: "ok" }
  | { kind: "no-target"; violation: QuotaThresholdViolation }
  | { kind: "move"; target: RoutePick; violation: QuotaThresholdViolation };

/** Nobody says what an agent is created for: development when its model does that, else the category it is switched on in. */
function categoryOf({ profiles, settings, provider, model }: PlanRerouteInput): Category {
  const isSame = (profile: RouterProfile) =>
    profile.provider.toLowerCase() === provider.toLowerCase() && profile.model === (model ?? null);
  const serves = (category: Category) =>
    resolveEffectiveRules(category, profiles, settings).some(({ profile, rule }) => rule.enabled && isSame(profile));
  return CATEGORIES.find(serves) ?? "dev";
}

/** Pure reroute decision shared by `agent.create.before` auto-fallback and `agent.turn.after` handover. */
export function planReroute(input: PlanRerouteInput): ReroutePlan {
  const reqProvider = input.provider.toLowerCase();
  const reqModel = input.model ?? null;
  const quota = matchQuotaWindows(reqProvider, reqModel, input.usage, input.nowMs);
  const violation = evaluateQuotaThreshold(quota, reqProvider, reqModel, input.settings);
  if (!violation) return { kind: "ok" };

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
    nowMs: input.nowMs,
  });

  const currentPool = quotaPoolKey(reqProvider, reqModel);
  const target = decision.picks.find((p) => {
    if (p.emergencyFallback) return false;
    if (input.requireModel && !p.model) return false;
    // Never silently escalate a read-only (`plan`) session into a writable mode on automatic reroute.
    if (decision.readOnly && p.modeId !== "plan") return false;
    if (input.asks && !canAsk(p.provider)) return false;
    if (input.requireOtherPool) {
      return quotaPoolKey(p.provider, p.model) !== currentPool;
    }
    const sameTarget =
      p.provider.toLowerCase() === reqProvider && (p.model ?? null) === reqModel;
    return !sameTarget;
  });

  if (!target) return { kind: "no-target", violation };
  const modeId = (input.asks && modeToHold(target.provider, target.modeId)) || target.modeId;
  return { kind: "move", target: { ...target, modeId }, violation };
}
