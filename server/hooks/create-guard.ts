// Refuses an agent on a blocked provider and, when the user wants it, replaces a model that is at its quota floor.

import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { RouterSettings } from "../../shared/policy.ts";
import { chosenCategory } from "../../shared/session-category.ts";
import { fetchDaemonState } from "../paseo/daemon-state.ts";
import type { SettingsCache } from "../paseo/settings-cache.ts";
import { planReroute } from "../routing/reroute.ts";
import { isAsking } from "../work/hold.ts";

export function addCreateGuard(server: PluginServerContext, policy: SettingsCache<RouterSettings>): () => void {
  return server.addHook("agent.create.before", async ({ request }, { paseo }) => {
    if (request.config.internal === true) return;
    if (request.metadata?.["model-router.bypass"] === true) return;

    const reqProvider = request.config.provider.toLowerCase();
    // The policy as saved now, while it has the guard look for another profile; refuses a blocked provider.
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
      return settings.createGuardMode === "auto-fallback" ? settings : null;
    };
    if (!(await guarding())) return;

    const state = await fetchDaemonState(paseo, false);
    // Asked again after the wait: the user may have saved meanwhile, and nothing waits between this read and the answer.
    const settings = await guarding();
    if (!settings) return;
    const readOnly = request.config.modeId === "plan";
    const plan = planReroute({
      profiles: state.profiles,
      disabledProviders: state.disabledProviders,
      usage: state.usage,
      settings,
      provider: request.config.provider,
      model: request.config.model,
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
    });
    if (plan.kind !== "move") return;

    const { target, violation } = plan;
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
        "model-router.rerouteReason": violation.summary,
      },
    };
  });
}
