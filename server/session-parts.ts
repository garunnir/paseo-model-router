// What an opening session is given, piece by piece and in the order it is given: the one place that says so. The hook
// (`hooks/open-session.ts`) hands the pieces to Paseo; `cli.ts --injection` prints them for every kind of session.

import { type Category, DEFAULT_ROUTER_SETTINGS, type RouterSettings } from "../shared/policy.ts";
import { type Audience, type SessionFacts, sessionAudience, sessionCategory, pageWorkspace } from "../shared/session-category.ts";
import { EMPTY_ROSTER, type Roster } from "../shared/staff/roster.ts";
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

/** Codex reads files with its shell alone, which a sealed session has not, nor a worker of PAS that waits for the user's answer. */
const FILE_TOOLS = ["read_file", "search_files", "list_files"] as const;
export type SessionTool = "pick_model" | "work_page" | (typeof FILE_TOOLS)[number];

/** Base tools by audience. The workspace page tool follows the category separately. */
const TOOLS: Readonly<Record<Audience, readonly SessionTool[]>> = {
  root: ["pick_model"],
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
}

const HINT =
  "Model Router is active: before creating or delegating to another agent (subagent, advisor, arena, handover, schedule), call `pick_model` to obtain the policy- and quota-approved provider, model, and mode instead of choosing manually. Call `create_agent` with the `create_agent` input of the pick, unchanged unless a rule names the change, plus `title` and `initialPrompt`: its `labels` tell the new session what kind of work it has and whether it answers to you or to the user. Leave out `background`, which hides the agent from the user, and `subscribe`: you are told when an agent attached to you ends (`create_schedule` takes only the `provider`).";

/** The resident assistant of the PAS plugin hands out work as cards, whose pipeline starts the worker: a session it made itself would escape that. */
const PAS_HINT =
  "Model Router is active: before handing out work, call `pick_model` to obtain the policy- and quota-approved provider, model, and mode instead of choosing manually. Hand it out as a card: pass the `create_agent` input of the pick, unchanged, as `launch` to `pas_card`, and the pipeline starts the worker. Call `create_agent` yourself only for a one-shot, read-only lookup by a `reader` that needs no card, with the `create_agent` input of the pick unchanged, plus `title` and `initialPrompt` and without `background` and `subscribe`.";
const hintFor = (session: OpenedSession) => (session.labels?.pas === "main" ? PAS_HINT : HINT);

/** Whether a session is told how to give work to others: never without `pick_model`. Art and writing are done in the session itself (it may still ask). */
const handsOutWork = (audience: Audience, category: Category): boolean =>
  toolsOf(audience, category).includes("pick_model") && (category === "orche" || category === "dev");


/** `provider` is left out by who asks for a kind of session. */
type OpenedSession = SessionFacts & { cwd: string; provider?: string };

interface Given {
  parts: SessionPart[];
  tools: readonly SessionTool[];
}

export async function sessionParts(session: OpenedSession, from: PartSources): Promise<Given> {
  const given = await partsOfKind(session, from);
  const text = await workPrompt(session);
  // Last, as it changes the most.
  return text ? { ...given, parts: [...given.parts, { id: "work-page", title: "작업 개요", source: "work_page", text }] } : given;
}

/** The CLI previews these parts and tools without reading a page for its synthetic workspace. */
export async function partsOfKind(session: OpenedSession, from: PartSources): Promise<Given> {
  if (session.purpose === "history") return { parts: [], tools: [] };
  const audience = sessionAudience(session);
  const category = sessionCategory(session);
  const own = toolsOf(audience, category);
  // Any of these may have a card, or work for one that has.
  const isWorker = ["pas_card", "pas.card-id", "paseo.parent-agent-id", "paseo.schedule-id"].some((label) => session.labels?.[label]);
  const readsFiles = (isWorker || isSealed(session)) && session.provider?.toLowerCase() === "codex";
  const tools: readonly SessionTool[] = [...own, ...(pageWorkspace(session) ? (["work_page"] as const) : []), ...(readsFiles ? FILE_TOOLS : [])];
  if (audience === "none") return { parts: [], tools };
  const handsOut = handsOutWork(audience, category);
  // Only what to inject is read here, so the defaults do.
  const isHinted = handsOut && ((await from.policy()) ?? DEFAULT_ROUTER_SETTINGS).injectSystemPromptHint;
  const hint = isHinted ? [{ id: "hint", title: "pick_model 안내", source: "server/session-parts.ts", text: hintFor(session) }] : [];
  // Readers and queue workers receive the same instructions in every category.
  if (audience === "queue" || audience === "reader") return { parts: hint, tools };
  // Only the user calls an employee by a nickname.
  const nicknames = audience === "root" && handsOut ? staffPrompt((await from.roster()) ?? EMPTY_ROSTER) : null;
  return {
    parts: [
      ...hint,
      ...(nicknames ? [{ id: "staff", title: "직원 별명", source: "직원 화면", text: nicknames }] : []),
    ],
    tools,
  };
}
