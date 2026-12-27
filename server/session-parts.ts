// What an opening session is given, piece by piece and in the order it is given: the one place that says so. The hook
// (`hooks/open-session.ts`) hands the pieces to Paseo; `cli.ts --injection` prints them for every kind of session.

import { type Category, DEFAULT_ROUTER_SETTINGS, type RouterSettings } from "../shared/policy.ts";
import { type Audience, type SessionFacts, sessionAudience, sessionCategory, sessionWork } from "../shared/session-category.ts";
import { EMPTY_ROSTER, type Roster } from "../shared/staff/roster.ts";
import { memoryPrompt } from "./memory/memory-prompt.ts";
import type { MemoryStore } from "./memory/memory-store.ts";
import { modelRules } from "./model-rules.ts";
import { categoryPart, promptParts } from "./session-prompts.ts";
import { staffPrompt } from "./staff/staff-prompt.ts";
import type { WorkPage } from "./work/work-pages.ts";
import { workPrompt } from "./work/work-prompt.ts";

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

export type SessionTool = "pick_model" | "remember_instruction" | "forget_instruction" | "work_page";

export interface PartSources {
  policy(): Promise<RouterSettings | null>;
  roster(): Promise<Roster | null>;
  memory: MemoryStore;
  /** The page of a work, null when there is none. */
  page(work: string): Promise<WorkPage | null>;
  /** The plugin's folder. */
  dir: string;
}

const HINT =
  "Model Router is active: before creating or delegating to another agent (subagent, advisor, arena, handover, schedule), call `pick_model` to obtain the policy- and quota-approved provider, model, and mode instead of choosing manually. Pass the `labels` it returns to `create_agent`, unchanged unless a rule names the change: they tell the new session what kind of work it has and whether it answers to you or to the user (`create_schedule` takes none).";

/** Development alone has text of its own. What holds for another category is what the user had remembered for it (standing memory). */
const DEV_FILES = ["dev.md"];

/** Whether a session is told how to give work to others. Art and writing are done in the session itself (it may still ask `pick_model`); a reviewer only reads. */
const handsOutWork = (audience: Audience, category: Category): boolean =>
  audience !== "queue" && audience !== "reviewer" && (category === "orche" || category === "dev");

/** Which of prompts/*.md a session is given. Those in prompts/on-demand/ are given to none: the ones given say when to read them. */
export function promptFiles(audience: Exclude<Audience, "none">, category: Category): string[] {
  // A queue worker's rules are the queue's own prompt; the engineering principles it always had come from here.
  if (audience === "queue") return DEV_FILES;
  if (audience === "reader") return ["reader.md"];
  const own = category === "dev" ? DEV_FILES : [];
  const root = audience === "root";
  const delegation = handsOutWork(audience, category) && (root || (audience === "delegated" && category === "dev"));
  return [...(root ? ["interactive.md"] : []), ...(delegation ? ["delegation.md"] : []), ...own];
}

interface Given {
  parts: SessionPart[];
  tools: SessionTool[];
}

/** `models` = the model the session opens with, when it is known; a caller that asks for a kind of session names all it wants the rules of. */
export async function sessionParts(session: SessionFacts & { cwd: string }, models: readonly string[], from: PartSources): Promise<Given> {
  const given = await partsOfKind(session, models, from);
  const work = sessionWork(session);
  const audience = sessionAudience(session);
  if (!work || audience === "none") return given;
  const text = await workPrompt(work, audience, sessionCategory(session), from.page);
  // Last, as it changes the most: what stands before it stays as it was.
  return text ? { ...given, parts: [...given.parts, { id: "work-page", title: "작업 개요", source: `work-pages/${work}.md`, text }] } : given;
}

/** What a session is given for the kind of session it is, whatever the work it belongs to. */
async function partsOfKind(session: SessionFacts & { cwd: string }, models: readonly string[], from: PartSources): Promise<Given> {
  if (session.purpose === "history") return { parts: [], tools: [] };
  // To every session of the model, queue workers, background helpers and those Paseo runs for itself included.
  const rules = (await Promise.all(models.map((model) => modelRules(model, from.dir)))).flat();
  const audience = sessionAudience(session);
  if (audience === "none") return { parts: rules, tools: [] };
  const category = sessionCategory(session);
  const prompts = await promptParts(promptFiles(audience, category), from.dir);
  // Readers and queue workers receive the same instructions in every category.
  if (audience === "queue" || audience === "reader") return { parts: [...rules, ...prompts], tools: [] };
  // Only what to inject is read here, so the defaults do.
  const settings = (await from.policy()) ?? DEFAULT_ROUTER_SETTINGS;
  const handsOut = handsOutWork(audience, category);
  // Only the user calls an employee by a nickname.
  const nicknames = settings.injectAgentTool && audience === "root" && handsOut ? staffPrompt((await from.roster()) ?? EMPTY_ROSTER) : null;
  const memory = audience === "helper" ? [] : await memoryPrompt(from.memory, category, session.cwd);
  // Only the user's own chat holds words of the user's to record, and only there is the page of a work written: a unit
  // does not change the overview it was handed.
  const tools: SessionTool[] =
    audience === "root" ? ["pick_model", "remember_instruction", "forget_instruction", "work_page"] : audience === "reviewer" ? [] : ["pick_model"];
  return {
    parts: [
      ...rules,
      ...(settings.injectSystemPromptHint && handsOut ? [{ id: "hint", title: "pick_model 안내", source: "server/session-parts.ts", text: HINT }] : []),
      categoryPart(category, from.dir),
      ...prompts,
      ...(nicknames ? [{ id: "staff", title: "직원 별명", source: "직원 화면", text: nicknames }] : []),
      ...memory.map((text) => ({ id: "memory", title: "기억", source: "기억 화면", text })),
    ],
    tools: settings.injectAgentTool ? tools : [],
  };
}
