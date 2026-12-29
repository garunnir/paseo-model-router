// The hold on the orchestrator of a work: it hands units out and does none, so its chat runs in a mode that asks before
// each edit and command, and the plugin answers (`hooks/hold-orchestrator.ts`). What a provider lets pass without asking
// in that mode, such as a read or what the user's saved rules allow, never gets here.

import type { AgentPermissionRequest, AgentPermissionResponse } from "@getpaseo/protocol/agent-types";

interface Asking {
  /** The modes that ask first; the first of them is the one a chat is put in. */
  modes: readonly [string, ...string[]];
  /** Paseo does not list the mode, so `create_agent` refuses it; a chat that is there, moved or rerouted at creation takes it. */
  notAtCreate?: true;
}

/** A provider that is not here is not held: OpenCode's modes were never tried for it. */
const ASKING: Readonly<Record<string, Asking>> = {
  claude: { modes: ["default", "plan"] },
  antigravity: { modes: ["default", "plan"] },
  codex: { modes: ["read-only"], notAtCreate: true },
};

const askingOf = (provider: string): Asking | undefined => ASKING[provider.toLowerCase()];

/** Whether a chat can be held there. */
export const canAsk = (provider: string): boolean => askingOf(provider) !== undefined;

export const isAsking = (provider: string, mode: string | null | undefined): boolean => Boolean(mode && askingOf(provider)?.modes.includes(mode));

/** The mode to put a held chat in; null when it already asks, or its provider is not held. */
export const modeToHold = (provider: string, mode: string | null | undefined): string | null =>
  isAsking(provider, mode) ? null : (askingOf(provider)?.modes[0] ?? null);

/** The mode to create an orchestrator in: the profile's own where the asking one is refused then. */
export const modeToCreate = (provider: string, mode: string | null): string | null =>
  askingOf(provider)?.notAtCreate ? mode : (modeToHold(provider, mode) ?? mode);

const REFUSED =
  "Refused: the workspace page is active. Leave implementation and checks to other sessions. Delegate if you can, otherwise report back.";

/**
 * The tools of Paseo and its plugins that a held chat is refused, and those that are approved before anyone asks
 * (`hooks/silent-tools.ts`). One not named here asks, and a held chat gets it: missing among the refused, it lets one unit
 * through; if the permitted had to be named, a missing one would stop the orchestrator at each update of Paseo.
 * Refused: what runs commands, writes a deliverable, in files or remote, or can change an agent's labels, which say who is held.
 * Silent: what an orchestrator calls all the time. Every session not created read-only gets these unasked, so nothing that
 * outlives the session, such as a schedule.
 */
const PASEO_TOOLS: Readonly<Record<string, "refused" | "silent">> = {
  create_terminal: "refused",
  send_terminal_keys: "refused",
  start_workspace_script: "refused",
  browser_evaluate: "refused",
  inbox_copy: "refused",
  notion_write: "refused",
  notion_upload_files: "refused",
  // As a whole: a Codex request does not say what the tool is called with.
  update_agent: "refused",

  pick_model: "silent",
  work_page: "silent",
  create_agent: "silent",
  send_agent_prompt: "silent",
  respond_to_permission: "silent",
  set_agent_mode: "silent",
  archive_agent: "silent",
  cancel_agent: "silent",
  subscribe_agent: "silent",
  unsubscribe_agent: "silent",
  get_agent_status: "silent",
  get_agent_activity: "silent",
  session_queue_status: "silent",
  // Only the orchestrators of the queue have it (its plugin); it reads their own result file and writes nothing.
  result_check: "silent",
  inspect_workspace: "silent",
  inspect_provider: "silent",
  inspect_schedule: "silent",
  list_agents: "silent",
  list_pending_permissions: "silent",
  list_agent_subscriptions: "silent",
  list_workspaces: "silent",
  list_models: "silent",
  list_profiles: "silent",
  list_providers: "silent",
  list_schedules: "silent",
  // Only sealed Codex sessions have these (`hooks/file-tools.ts`).
  read_file: "silent",
  search_files: "silent",
  list_files: "silent",
};

/**
 * What only reads in Atom, the user's knowledge base (the plugin `atom` attaches the server). A held chat gets these, approved
 * beforehand like the silent ones above. Here the permitted are named: a new tool of Atom may write. `evaluate_cards` is left
 * out because it sends cards to an outside service.
 */
const ATOM_READS: ReadonlySet<string> = new Set([
  "get_card",
  "get_backlinks",
  "get_node",
  "list_children",
  "get_tree",
  "compile_subtree",
  "search_cards",
  "get_card_neighbors",
  "list_cards_to_check",
]);

export const SILENT_TOOLS: readonly { server: string; tool: string }[] = [
  ...Object.keys(PASEO_TOOLS).filter((tool) => PASEO_TOOLS[tool] === "silent").map((tool) => ({ server: "paseo", tool })),
  ...[...ATOM_READS].map((tool) => ({ server: "atom", tool })),
];

/** Of Paseo's `ToolCallDetail`, those that only read. */
const READS = new Set(["read", "search", "fetch"]);

function passes({ mcp, detail }: AgentPermissionRequest): boolean {
  if (mcp?.server === "atom") return ATOM_READS.has(mcp.tool);
  if (mcp) return mcp.server === "paseo" && PASEO_TOOLS[mcp.tool] !== "refused";
  return detail !== undefined && READS.has(detail.type);
}

/** The answer to what a held chat asks; null = it is the user's to answer, such as a question or a plan. */
export function holdAnswer(request: AgentPermissionRequest): AgentPermissionResponse | null {
  if (request.kind !== "tool") return null;
  return passes(request) ? { behavior: "allow" } : { behavior: "deny", message: REFUSED };
}
