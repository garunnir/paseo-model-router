// What an opening session is given, piece by piece and in the order it is given: the one place that says so. The hook
// (`hooks/open-session.ts`) hands the pieces to Paseo; `cli.ts --injection` prints them for every kind of session.

import { type Category, DEFAULT_ROUTER_SETTINGS, type RouterSettings } from "../shared/policy.ts";
import { type Audience, type SessionFacts, sessionAudience, sessionCategory, pageWorkspace } from "../shared/session-category.ts";
import { EMPTY_ROSTER, type Roster } from "../shared/staff/roster.ts";
import { memoryPrompt } from "./memory/memory-prompt.ts";
import type { MemoryStore } from "./memory/memory-store.ts";
import { modelRules } from "./model-rules.ts";
import { categoryPart, promptParts } from "./session-prompts.ts";
import { staffPrompt } from "./staff/staff-prompt.ts";
import { isSealed } from "./work/seal.ts";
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

/** Codex reads files with its shell alone, which a sealed session has not. */
const FILE_TOOLS = ["read_file", "search_files", "list_files"] as const;
export type SessionTool = "pick_model" | "remember_instruction" | "forget_instruction" | "work_page" | (typeof FILE_TOOLS)[number];

/** Base tools by audience. The workspace page tool follows the category separately. */
const TOOLS: Readonly<Record<Audience, readonly SessionTool[]>> = {
  root: ["pick_model", "remember_instruction", "forget_instruction"],
  delegated: ["pick_model"],
  helper: ["pick_model"],
  reviewer: [],
  reader: [],
  queue: [],
  none: [],
};

/** Of the queue's workers its orchestrators alone hand out work. */
const toolsOf = (audience: Audience, category: Category): readonly SessionTool[] =>
  audience === "queue" && category === "orche" ? ["pick_model"] : TOOLS[audience];

export interface PartSources {
  policy(): Promise<RouterSettings | null>;
  roster(): Promise<Roster | null>;
  memory: MemoryStore;
  /** The plugin's folder. */
  dir: string;
}

const HINT =
  "Model Router is active: before creating or delegating to another agent (subagent, advisor, arena, handover, schedule), call `pick_model` to obtain the policy- and quota-approved provider, model, and mode instead of choosing manually. Call `create_agent` with the `create_agent` input of the pick, unchanged unless a rule names the change, plus `title` and `initialPrompt`: its `labels` tell the new session what kind of work it has and whether it answers to you or to the user. Leave out `background`, which hides the agent from the user, and `subscribe`: you are told when an agent attached to you ends (`create_schedule` takes only the `provider`).";

/** Development alone has text of its own. What holds for another category is what the user had remembered for it (standing memory). */
const DEV_FILES = ["dev.md"];

/** Whether a session is told how to give work to others: never without `pick_model`. Art and writing are done in the session itself (it may still ask). */
const handsOutWork = (audience: Audience, category: Category): boolean =>
  toolsOf(audience, category).includes("pick_model") && (category === "orche" || category === "dev");

/** Which of prompts/*.md a session is given. */
export function promptFiles(audience: Exclude<Audience, "none">, category: Category): string[] {
  // A queue worker's rules are the queue's own prompt; the engineering principles it always had come from here.
  if (audience === "queue") return DEV_FILES;
  if (audience === "reader") return ["reader.md"];
  const own = category === "dev" ? DEV_FILES : [];
  const root = audience === "root";
  const delegation = handsOutWork(audience, category) && (root || (audience === "delegated" && category === "dev"));
  return [...(root ? ["interactive.md"] : []), ...(delegation ? ["delegation.md"] : []), ...own];
}

/** `provider` is left out by who asks for a kind of session. */
type OpenedSession = SessionFacts & { cwd: string; provider?: string };

interface Given {
  parts: SessionPart[];
  tools: readonly SessionTool[];
}

/** `models` = the model the session opens with, when it is known; a caller that asks for a kind of session names all it wants the rules of. */
export async function sessionParts(session: OpenedSession, models: readonly string[], from: PartSources): Promise<Given> {
  const given = await partsOfKind(session, models, from);
  const text = await workPrompt(session);
  // Last, as it changes the most.
  return text ? { ...given, parts: [...given.parts, { id: "work-page", title: "작업 개요", source: "work_page", text }] } : given;
}

/** The CLI previews these parts and tools without reading a page for its synthetic workspace. */
export async function partsOfKind(session: OpenedSession, models: readonly string[], from: PartSources): Promise<Given> {
  if (session.purpose === "history") return { parts: [], tools: [] };
  // To every session of the model, queue workers, background helpers and those Paseo runs for itself included.
  const rules = (await Promise.all(models.map((model) => modelRules(model, from.dir)))).flat();
  const audience = sessionAudience(session);
  const category = sessionCategory(session);
  const own = toolsOf(audience, category);
  const readsFiles = isSealed(session) && session.provider?.toLowerCase() === "codex";
  const tools: readonly SessionTool[] = [...own, ...(pageWorkspace(session) ? (["work_page"] as const) : []), ...(readsFiles ? FILE_TOOLS : [])];
  if (audience === "none") return { parts: rules, tools };
  const prompts = await promptParts(promptFiles(audience, category), from.dir);
  const handsOut = handsOutWork(audience, category);
  // Only what to inject is read here, so the defaults do.
  const isHinted = handsOut && ((await from.policy()) ?? DEFAULT_ROUTER_SETTINGS).injectSystemPromptHint;
  const hint = isHinted ? [{ id: "hint", title: "pick_model 안내", source: "server/session-parts.ts", text: HINT }] : [];
  // Readers and queue workers receive the same instructions in every category.
  if (audience === "queue" || audience === "reader") return { parts: [...rules, ...hint, ...prompts], tools };
  // Only the user calls an employee by a nickname.
  const nicknames = audience === "root" && handsOut ? staffPrompt((await from.roster()) ?? EMPTY_ROSTER) : null;
  const memory = audience === "helper" ? [] : await memoryPrompt(from.memory, category, session.cwd);
  return {
    parts: [
      ...rules,
      ...hint,
      categoryPart(category, from.dir),
      ...prompts,
      ...(nicknames ? [{ id: "staff", title: "직원 별명", source: "직원 화면", text: nicknames }] : []),
      ...memory.map((text) => ({ id: "memory", title: "기억", source: "기억 화면", text })),
    ],
    tools,
  };
}
