// Refuses an agent on a blocked provider, and replaces a model nobody may work with: one switched off in every category, or on
// a provider switched off in Paseo. One at its quota floor is replaced when the user wants it.

import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { RouterSettings } from "../../shared/policy.ts";
import { chosenCategory } from "../../shared/session-category.ts";
import { fetchDaemonConfig, readUsage, usageOrNone } from "../paseo/daemon-state.ts";
import type { SettingsCache } from "../paseo/settings-cache.ts";
import { unusableModel } from "../routing/profile-rows.ts";
import { isQuotaCause, planReroute } from "../routing/reroute.ts";
import { endWhenSpent } from "../urgent/mobilize.ts";
import type { UrgentStore } from "../urgent/urgent-store.ts";
import { isAsking } from "../work/hold.ts";

export function addCreateGuard(server: PluginServerContext, policy: SettingsCache<RouterSettings>, urgent: UrgentStore): () => void {
  return server.addHook("agent.create.before", async ({ request }, { paseo }) => {
    if (request.config.internal === true) return;
    if (request.metadata?.["model-router.bypass"] === true) return;

    const reqProvider = request.config.provider.toLowerCase();
    // The policy as saved now; refuses a blocked provider.
    const guarding = async () => {
      const settings = await policy.read();
      if (!settings) {
        // Refusing would stop every new chat, and nobody knows which providers the user blocked.
        console.error("[model-router] policy unreadable: this agent is created unchecked.");
        return null;
      }
      if (settings.blockedProviders.some((p) => p.toLowerCase() === reqProvider)) {
        throw new Error(
          `[model-router] Provider '${request.config.provider}' is blocked in Settings → Plugins → Model Router.`,
        );
      }
      return settings;
    };
    if (!(await guarding())) return;

    const config = await fetchDaemonConfig(paseo).catch((err) => {
      // A throw here would stop every new agent, also one there is nothing to say against.
      console.error("[model-router] Paseo's config unreadable: this agent is created as asked.", err);
      return null;
    });
    const known = await guarding();
    if (!known || !config) return;
    const { profiles, disabledProviders } = config;
    // The usage can take long, so it is waited for only when there is something to replace, or there may be.
    const own = { provider: request.config.provider, model: request.config.model ?? null };
    if (known.createGuardMode !== "auto-fallback" && !unusableModel(own, profiles, disabledProviders, known)) return;
    const seen = await urgent.read();
    const usage = await usageOrNone(readUsage(paseo, false));
    // Asked again after the wait: the user may have saved meanwhile, and nothing waits between this read and the answer.
    const settings = await guarding();
    if (!settings) return;
    void endWhenSpent(urgent, seen, { ...config, usage }, settings);
    const readOnly = request.config.modeId === "plan";
    const plan = planReroute({
      profiles,
      disabledProviders,
      usage,
      settings,
      provider: request.config.provider,
      model: request.config.model,
      floor: settings.createGuardMode === "auto-fallback",
      requireOtherPool: false,
      requireModel: false,
      readOnly,
      // As an orchestrator is created. The labels that would tell one are not shown here, so it holds for any session.
      asks: !readOnly && isAsking(request.config.provider, request.config.modeId),
      // Nobody tells this hook whether anyone will answer the new agent, so one that only reads goes where a write is refused
      // without asking. For one that writes nothing is said: it would change the mode it gets.
      unattended: readOnly,
      // Only the user's choice: this hook is not shown the labels.
      category: chosenCategory(request.metadata) ?? undefined,
      urgentPool: urgent.pool(),
    });
    if (plan.kind === "no-target" && !isQuotaCause(plan.cause.kind)) {
      // As at the floor: refusing would leave the user without a new chat.
      console.error(`[model-router] nobody can take over from ${own.provider}/${own.model ?? "default"} (${plan.cause.summary}): this agent is created as asked.`);
    }
    if (plan.kind !== "move") return;

    const { target, cause } = plan;
    const sameProvider = target.provider.toLowerCase() === reqProvider;
    const {
      featureValues: _oldFeatures,
      providerOptions: oldProviderOptions,
      modeId: oldModeId,
      thinkingOptionId: oldThinkingId,
      ...preservedConfig
    } = request.config;

    return {
      ...request,
      config: {
        ...preservedConfig,
        provider: target.provider as typeof request.config.provider,
        model: target.model ?? undefined,
        modeId: target.modeId ?? (sameProvider ? oldModeId : undefined),
        thinkingOptionId: target.thinkingOptionId ?? (sameProvider ? oldThinkingId : undefined),
        providerOptions: target.options
          ? (target.options as typeof oldProviderOptions)
          : sameProvider
            ? oldProviderOptions
            : undefined,
      },
      metadata: {
        ...(request.metadata ?? {}),
        "model-router.reroutedFrom": `${request.config.provider}/${request.config.model ?? "default"}`,
        "model-router.rerouteReason": cause.summary,
      },
    };
  });
}
