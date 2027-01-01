// Hands an opening session what `session-parts.ts` says it is given. The plugin's only `agent.open.before` hook.

import path from "node:path";
import type { PluginHooks, PluginServerContext } from "@getpaseo/plugin/server";
import type { RouterSettings } from "../../shared/policy.ts";
import { hasBrokenLabel, SESSION_LABEL, sessionCategory } from "../../shared/session-category.ts";
import type { Roster } from "../../shared/staff/roster.ts";
import { textsToSend } from "../created-with.ts";
import { outside } from "../outside.ts";
import type { SettingsCache } from "../paseo/settings-cache.ts";
import { pendingSwitches } from "../pending-switch.ts";
import { sessionParts, type SessionTool } from "../session-parts.ts";
import type { UrgentStore } from "../urgent/urgent-store.ts";
import type { SharedUsage } from "../usage/shared-usage.ts";
import { isSealed, sealedLaunch } from "../work/seal.ts";
import { createFileTools } from "./file-tools.ts";
import { createPickModelTool } from "./pick-model-tool.ts";
import { createWorkPageTool } from "./work-page-tool.ts";

type OpenRequest = PluginHooks["agent.open.before"]["request"];

export function addSessionOpening(
  server: PluginServerContext,
  policy: SettingsCache<RouterSettings>,
  roster: SettingsCache<Roster>,
  urgent: UrgentStore,
  usage: SharedUsage,
): () => void {
  const tools: Record<SessionTool, OpenRequest["tools"][number]> = {
    pick_model: createPickModelTool(policy, roster, urgent, usage),
    work_page: createWorkPageTool(),
    ...createFileTools(),
  };
  return server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    if (request.purpose === "history") return;
    if (hasBrokenLabel(request)) console.error(`[model-router] label ${SESSION_LABEL} of ${request.agentId} is not <category>:<kind> and does not count:`, request.labels[SESSION_LABEL]);
    // Paseo opens the session a chat is moved to as a new one.
    if (request.reason === "create") {
      pendingSwitches.take(request.agentId, request.provider);
      if (request.metadata?.["model-router.pendingMoves"]) {
        void pendingSwitches.publish(paseo, request.agentId).catch((error) => console.error("[model-router] clearing moves:", error));
      }
    }
    const given = await sessionParts(request, { policy: policy.read, roster: roster.read });
    const texts = await textsToSend({
      folder: path.join(outside().paseoHome, "plugin-data", "model-router", "created-with"),
      owner: "Model Router",
      opening: request,
      category: sessionCategory(request),
      stored: () => paseo.agents.ref(request.agentId).refresh(),
    }, given.parts);
    const seal = isSealed(request) ? await sealedLaunch(request) : null;
    if (texts.length === 0 && !given.tools.length && !seal) return;
    return {
      ...request,
      ...seal,
      tools: [...request.tools, ...given.tools.map((name) => tools[name])],
      appendSystemPrompt: [...(request.appendSystemPrompt ?? []), ...texts],
    };
  });
}
