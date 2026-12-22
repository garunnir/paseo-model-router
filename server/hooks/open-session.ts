// What an opening session is given: the `pick_model` tool, the hint to use it, the interactive rules and the nicknames.

import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { RouterSettings } from "../../shared/policy.ts";
import type { Roster } from "../../shared/staff/roster.ts";
import { INTERACTIVE_PROMPT, openAudience } from "../interactive-prompt.ts";
import type { SettingsCache } from "../paseo/settings-cache.ts";
import { staffPrompt } from "../staff/staff-prompt.ts";
import { createPickModelTool } from "./pick-model-tool.ts";

const SYSTEM_PROMPT_HINT =
  "Model Router is active: before creating or delegating to another agent (subagent, advisor, arena, handover, schedule), call `pick_model` to obtain the policy- and quota-approved provider, model, and mode instead of choosing manually.";

export function addSessionOpening(
  server: PluginServerContext,
  policy: SettingsCache<RouterSettings>,
  roster: SettingsCache<Roster>,
): () => void {
  const pickModelTool = createPickModelTool(policy, roster);
  return server.addHook("agent.open.before", async ({ request }) => {
    const audience = openAudience(request);
    if (audience === "none") return;
    const settings = await policy.readOrDefault();
    const nicknames =
      settings.injectAgentTool && audience === "interactive" ? staffPrompt(await roster.readOrDefault()) : null;
    const extraPrompt = [
      ...(settings.injectSystemPromptHint ? [SYSTEM_PROMPT_HINT] : []),
      ...(audience === "interactive" ? [INTERACTIVE_PROMPT] : []),
      ...(nicknames ? [nicknames] : []),
    ];
    if (!settings.injectAgentTool && extraPrompt.length === 0) return;

    return {
      ...request,
      tools: settings.injectAgentTool ? [...request.tools, pickModelTool] : request.tools,
      appendSystemPrompt:
        extraPrompt.length > 0
          ? [...(request.appendSystemPrompt ?? []), ...extraPrompt]
          : request.appendSystemPrompt,
    };
  });
}
