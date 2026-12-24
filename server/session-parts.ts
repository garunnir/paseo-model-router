// What an opening session is given, piece by piece and in the order it is given: the one place that says so. The hook
// (`hooks/open-session.ts`) hands the pieces to Paseo; `cli.ts --injection` prints them for every kind of session.

import { DEFAULT_ROUTER_SETTINGS, type RouterSettings } from "../shared/policy.ts";
import { type SessionFacts, sessionAudience, sessionCategory } from "../shared/session-category.ts";
import { EMPTY_ROSTER, type Roster } from "../shared/staff/roster.ts";
import { memoryPrompt } from "./memory/memory-prompt.ts";
import type { MemoryStore } from "./memory/memory-store.ts";
import { modelRules } from "./model-rules.ts";
import { sessionPrompts } from "./session-prompts.ts";
import { staffPrompt } from "./staff/staff-prompt.ts";

export interface SessionPart {
  /** The same for the same piece in every kind of session, whatever its text there. */
  id: string;
  /** What the user reads for it. */
  title: string;
  /** Where to change it: a file of this plugin, or a screen. */
  source: string;
  text: string;
  /** Given only to a session that runs this model. */
  when?: { model: string };
}

export type SessionTool = "pick_model" | "remember_instruction";

export interface PartSources {
  policy(): Promise<RouterSettings | null>;
  roster(): Promise<Roster | null>;
  memory: MemoryStore;
  /** The plugin's folder. */
  dir: string;
}

const HINT =
  "Model Router is active: before creating or delegating to another agent (subagent, advisor, arena, handover, schedule), call `pick_model` to obtain the policy- and quota-approved provider, model, and mode instead of choosing manually. Pass the `labels` it returns to `create_agent`, unchanged unless a rule names the change: they tell the new session what kind of work it has and whether it answers to you or to the user (`create_schedule` takes none).";

/** `models` = the model the session opens with, when it is known; a caller that asks for a kind of session names all it wants the rules of. */
export async function sessionParts(
  session: SessionFacts & { cwd: string },
  models: readonly string[],
  from: PartSources,
): Promise<{ parts: SessionPart[]; tools: SessionTool[] }> {
  if (session.purpose === "history") return { parts: [], tools: [] };
  // To every session of the model, queue workers, background helpers and those Paseo runs for itself included.
  const rules = (await Promise.all(models.map((model) => modelRules(model, from.dir)))).flat();
  const audience = sessionAudience(session);
  if (audience === "none") return { parts: rules, tools: [] };
  const category = sessionCategory(session);
  const prompts = await sessionPrompts(audience, category, from.dir);
  // Neither the tool nor the hint: a queue worker hands out no work.
  if (audience === "queue") return { parts: [...rules, ...prompts], tools: [] };
  // Only what to inject is read here, so the defaults do.
  const settings = (await from.policy()) ?? DEFAULT_ROUTER_SETTINGS;
  const nicknames = settings.injectAgentTool && audience !== "helper" ? staffPrompt((await from.roster()) ?? EMPTY_ROSTER) : null;
  const memory = audience === "helper" ? [] : await memoryPrompt(from.memory, category, session.cwd);
  // Only the user's own chat holds words of the user's to record.
  const tools: SessionTool[] = audience === "root" ? ["pick_model", "remember_instruction"] : ["pick_model"];
  return {
    parts: [
      ...rules,
      ...(settings.injectSystemPromptHint ? [{ id: "hint", title: "pick_model 안내", source: "server/session-parts.ts", text: HINT }] : []),
      ...prompts,
      ...(nicknames ? [{ id: "staff", title: "직원 별명", source: "직원 화면", text: nicknames }] : []),
      ...memory.map((text) => ({ id: "memory", title: "기억", source: "기억 화면", text })),
    ],
    tools: settings.injectAgentTool ? tools : [],
  };
}
