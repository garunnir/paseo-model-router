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
  "Refused: this chat is the orchestrator of a work. It does no unit itself and changes no agent's record. Hand a unit out: `pick_model`, then `create_agent`.";

/**
 * The tools of Paseo and its plugins that a held chat does not get. A new tool belongs here when it runs commands, writes a
 * deliverable, in files or remote, or can change an agent's labels, which say who is held. The refused ones are named, not the permitted: a
 * tool missing here lets one unit through, while one missing there would stop the orchestrator at each update of Paseo.
 */
const REFUSED_TOOLS = new Set([
  "create_terminal",
  "send_terminal_keys",
  "start_workspace_script",
  "inbox_copy",
  "notion_write",
  "notion_upload_files",
  // As a whole: a Codex request does not say what the tool is called with.
  "update_agent",
]);
/** Of Paseo's `ToolCallDetail`, those that only read. */
const READS = new Set(["read", "search", "fetch"]);
/** One file as a branch has it, with nothing around it: the checkout can be behind. Antigravity asks for this too. */
const GIT_SHOW = /^git show [\w./~][\w./~-]*:[\p{L}\p{N}_./-]+$/u;

function passes({ mcp, detail }: AgentPermissionRequest): boolean {
  if (mcp) return mcp.server === "paseo" && !REFUSED_TOOLS.has(mcp.tool);
  if (!detail) return false;
  return detail.type === "shell" ? GIT_SHOW.test(detail.command) : READS.has(detail.type);
}

/** The answer to what a held chat asks; null = it is the user's to answer, such as a question or a plan. */
export function holdAnswer(request: AgentPermissionRequest): AgentPermissionResponse | null {
  if (request.kind !== "tool") return null;
  return passes(request) ? { behavior: "allow" } : { behavior: "deny", message: REFUSED };
}
