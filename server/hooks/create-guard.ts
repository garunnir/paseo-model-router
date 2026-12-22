// Refuses an agent on a blocked provider and, when the user wants it, replaces a model that is at its quota floor.

import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { RouterSettings } from "../../shared/policy.ts";
import { fetchDaemonState } from "../paseo/daemon-state.ts";
import type { SettingsCache } from "../paseo/settings-cache.ts";
import { planReroute } from "../routing/reroute.ts";

export function addCreateGuard(server: PluginServerContext, policy: SettingsCache<RouterSettings>): () => void {
  return server.addHook("agent.create.before", async ({ request }, { paseo }) => {
    if (request.config.internal === true) return;
    if (request.metadata?.["model-router.bypass"] === true) return;

    const settings = await policy.read();
    if (!settings) {
      // Refusing would stop every new chat, and nobody knows which providers the user blocked.
      console.error("[model-router] policy unreadable: this agent is created unchecked.");
      return;
    }
    const reqProvider = request.config.provider.toLowerCase();
    const blocked = new Set(settings.blockedProviders.map((p) => p.toLowerCase()));

    if (blocked.has(reqProvider)) {
      throw new Error(
        `[model-router] Provider '${request.config.provider}' is blocked in Settings → Plugins → Model Router.`,
      );
    }

    if (settings.createGuardMode !== "auto-fallback") return;

    const state = await fetchDaemonState(paseo, false);
    const plan = planReroute({
      profiles: state.profiles,
      disabledProviders: state.disabledProviders,
      usage: state.usage,
      settings,
      provider: request.config.provider,
      model: request.config.model,
      requireOtherPool: false,
      requireModel: false,
      readOnly: request.config.modeId === "plan",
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
