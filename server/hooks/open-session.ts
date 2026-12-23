// What an opening session is given: the tools, the hint to use `pick_model`, the rules for its kind, the nicknames and
// the standing memory.

import type { PluginServerContext } from "@getpaseo/plugin/server";
import { DEFAULT_ROUTER_SETTINGS, type RouterSettings } from "../../shared/policy.ts";
import { EMPTY_ROSTER, type Roster } from "../../shared/staff/roster.ts";
import { sessionAudience, sessionCategory } from "../../shared/session-category.ts";
import { memoryPrompt } from "../memory/memory-prompt.ts";
import type { MemoryStore } from "../memory/memory-store.ts";
import { pluginDir } from "../paseo/plugin-dir.ts";
import type { SettingsCache } from "../paseo/settings-cache.ts";
import { sessionPrompts } from "../session-prompts.ts";
import { staffPrompt } from "../staff/staff-prompt.ts";
import { createPickModelTool } from "./pick-model-tool.ts";
import { createRememberTool } from "./remember-tool.ts";

const SYSTEM_PROMPT_HINT =
  "Model Router is active: before creating or delegating to another agent (subagent, advisor, arena, handover, schedule), call `pick_model` to obtain the policy- and quota-approved provider, model, and mode instead of choosing manually. Pass the `labels` it returns to `create_agent`, unchanged unless a rule names the change: they tell the new session what kind of work it has and whether it answers to you or to the user (`create_schedule` takes none).";

export function addSessionOpening(
  server: PluginServerContext,
  policy: SettingsCache<RouterSettings>,
  roster: SettingsCache<Roster>,
  memory: MemoryStore,
): () => void {
  const pickModelTool = createPickModelTool(policy, roster);
  const rememberTool = createRememberTool(memory);
  return server.addHook("agent.open.before", async ({ request }) => {
    const audience = sessionAudience(request);
    if (audience === "none") return;
    const category = sessionCategory(request);
    const rules = await sessionPrompts(audience, category, pluginDir());
    // Neither the tool nor the hint: a queue worker hands out no work.
    if (audience === "queue") return { ...request, appendSystemPrompt: [...(request.appendSystemPrompt ?? []), ...rules] };
    // Only what to inject is read here, so the defaults do.
    const settings = (await policy.read()) ?? DEFAULT_ROUTER_SETTINGS;
    const nicknames =
      settings.injectAgentTool && audience !== "helper" ? staffPrompt((await roster.read()) ?? EMPTY_ROSTER) : null;
    const extraPrompt = [
      ...(settings.injectSystemPromptHint ? [SYSTEM_PROMPT_HINT] : []),
      ...rules,
      ...(nicknames ? [nicknames] : []),
      ...(audience === "helper" ? [] : await memoryPrompt(memory, category, request.cwd)),
    ];
    // Only the user's own chat holds words of the user's to record.
    const tools = audience === "root" ? [pickModelTool, rememberTool] : [pickModelTool];

    return {
      ...request,
      tools: settings.injectAgentTool ? [...request.tools, ...tools] : request.tools,
      appendSystemPrompt: [...(request.appendSystemPrompt ?? []), ...extraPrompt],
    };
  });
}
