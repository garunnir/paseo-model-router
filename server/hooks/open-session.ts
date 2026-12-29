// Hands an opening session what `session-parts.ts` says it is given. The plugin's only `agent.open.before` hook.

import type { PluginHooks, PluginServerContext } from "@getpaseo/plugin/server";
import type { RouterSettings } from "../../shared/policy.ts";
import { hasBrokenLabel, SESSION_LABEL } from "../../shared/session-category.ts";
import type { Roster } from "../../shared/staff/roster.ts";
import type { MemoryStore } from "../memory/memory-store.ts";
import { openingModel } from "../model-rules.ts";
import { pluginDir } from "../paseo/plugin-dir.ts";
import type { SettingsCache } from "../paseo/settings-cache.ts";
import { pendingSwitches } from "../pending-switch.ts";
import { sessionParts, type SessionTool } from "../session-parts.ts";
import { isSealed, sealedLaunch } from "../work/seal.ts";
import { createFileTools } from "./file-tools.ts";
import { createForgetTool } from "./forget-tool.ts";
import { createPickModelTool } from "./pick-model-tool.ts";
import { createRememberTool } from "./remember-tool.ts";
import { createWorkPageTool } from "./work-page-tool.ts";

type OpenRequest = PluginHooks["agent.open.before"]["request"];

export function addSessionOpening(
  server: PluginServerContext,
  policy: SettingsCache<RouterSettings>,
  roster: SettingsCache<Roster>,
  memory: MemoryStore,
): () => void {
  const tools: Record<SessionTool, OpenRequest["tools"][number]> = {
    pick_model: createPickModelTool(policy, roster),
    remember_instruction: createRememberTool(memory),
    forget_instruction: createForgetTool(memory),
    work_page: createWorkPageTool(),
    ...createFileTools(),
  };
  return server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    if (request.purpose === "history") return;
    if (hasBrokenLabel(request)) console.error(`[model-router] label ${SESSION_LABEL} of ${request.agentId} is not <category>:<kind> and does not count:`, request.labels[SESSION_LABEL]);
    // Paseo opens the session a chat is moved to as a new one.
    let model = request.reason === "create" ? pendingSwitches.take(request.agentId, request.provider) : null;
    try {
      model ??= openingModel(request, (await paseo.agents.ref(request.agentId).refresh())?.agent ?? null);
    } catch (err) {
      // A throw here would stop the session from opening: it goes on without the rules of its model.
      console.error("[model-router] model rules skipped:", err);
    }
    // After the wait above: the policy is read in there.
    const given = await sessionParts(request, model ? [model] : [], { policy: policy.read, roster: roster.read, memory, dir: pluginDir() });
    const seal = isSealed(request) ? await sealedLaunch(request) : null;
    if (given.parts.length === 0 && !seal) return;
    return {
      ...request,
      ...seal,
      tools: [...request.tools, ...given.tools.map((name) => tools[name])],
      appendSystemPrompt: [...(request.appendSystemPrompt ?? []), ...given.parts.map((part) => part.text)],
    };
  });
}
