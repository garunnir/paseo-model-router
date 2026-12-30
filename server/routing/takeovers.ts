// Every model nobody may work with and who takes a chat over from it, for a screen, which routes nothing itself. The same
// answer as the move after a turn gives (`reroute.ts`).

import { CATEGORIES, type Category, type RouterSettings } from "../../shared/policy.ts";
import type { RouterProfile, Takeover } from "../../shared/route.ts";
import { staffKey } from "../../shared/staff/staff-key.ts";
import type { NormalizedUsageProvider } from "../../shared/usage.ts";
import { type ChatModel, isSameModel } from "../../shared/verdict.ts";
import { isQuotaCause, planReroute } from "./reroute.ts";

export function listTakeovers(state: {
  profiles: readonly RouterProfile[];
  /** In lower case. */
  disabledProviders: ReadonlySet<string>;
  usage: readonly NormalizedUsageProvider[];
  settings: RouterSettings;
  urgentPool?: string | null;
  nowMs?: number;
}): Takeover[] {
  const { profiles, disabledProviders, settings } = state;
  const plan = (chat: ChatModel, category: Category) =>
    planReroute({ ...state, ...chat, category, floor: false, requireOtherPool: false, requireModel: true });
  const taker = (chat: ChatModel, category: Category): RouterProfile | null => {
    const made = plan(chat, category);
    return made.kind === "move" ? (profiles.find(({ id }) => id === made.target.profileId) ?? null) : null;
  };
  const byCategory = (takerIn: (category: Category) => Takeover["takers"][Category]) =>
    Object.fromEntries(CATEGORIES.map((category) => [category, takerIn(category)])) as Takeover["takers"];

  // A chat can run a model of the provider that no profile names, so the provider stands for all its models and the employee
  // is found by the screen, which knows the model.
  const providers = [...new Set([...settings.blockedProviders.map((id) => id.toLowerCase()), ...disabledProviders])];
  const wholeProviders = providers.flatMap((provider): Takeover[] => {
    const made = plan({ provider, model: null }, "dev");
    if (made.kind === "ok" || isQuotaCause(made.cause.kind)) return [];
    const takers = byCategory((category) => ({
      sameStaff: Object.fromEntries(
        profiles.flatMap(({ model }) => {
          const employee = staffKey(model);
          const profile = employee && taker({ provider, model }, category);
          return employee && profile && staffKey(profile.model) === employee ? [[employee, profile.id]] : [];
        }),
      ),
      anyone: taker({ provider, model: null }, category)?.id ?? null,
    }));
    return [{ provider, cause: made.cause.kind, takers }];
  });

  const models = profiles.filter(
    (profile, at) => !providers.includes(profile.provider.toLowerCase()) && profiles.findIndex((other) => isSameModel(other, profile)) === at,
  );
  const singleModels = models.flatMap(({ provider, model }): Takeover[] => {
    const made = plan({ provider, model }, "dev");
    if (made.kind === "ok" || isQuotaCause(made.cause.kind)) return [];
    const takers = byCategory((category) => ({ sameStaff: {}, anyone: taker({ provider, model }, category)?.id ?? null }));
    return [{ provider, model, cause: made.cause.kind, takers }];
  });
  return [...wholeProviders, ...singleModels];
}
