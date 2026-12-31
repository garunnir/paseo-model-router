// The seal on orchestrators, as Claude Code, Codex and Antigravity run it before each tool call: `node pre-tool-use.mjs
// <claude|codex|antigravity>`, named in the user's own settings of each (AGENTS.md). `opencode-guard.mjs` runs it for OpenCode, for the guards alone. The guards of the boot drive and of the
// live databases (`live-data.mjs`) run in every session. The separate orchestrator seal uses `server/work/sealed-tools.json`, which
// OpenCode is given as permissions instead. In a marked session, a call it cannot read is refused.
// The same hook holds a worker of the PAS plugin back while its card waits for the user's answer (`waiting` below).

import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { bootWrite, physical, written } from "./boot-drive.mjs";
import { LIVE_DATA, liveWrite } from "./live-data.mjs";

const isAntigravity = process.argv[2] === "antigravity";

/**
 * Codex writes `-` as `_` in the name of a server. Antigravity adds `_` and 8 hex digits to that of a session's own server
 * when its global settings name one the same (`blender_91e21b0c`, agy 1.6.4).
 */
const plain = (server) => server.toLowerCase().replaceAll("-", "_").replace(/_[0-9a-f]{8}$/, "");

const lists = () => JSON.parse(readFileSync(new URL("../server/work/sealed-tools.json", import.meta.url), "utf8"));

/** The tool that is called, and its server when it is one of an MCP server. */
function named(call) {
  const name = isAntigravity ? call.toolCall.name : call.tool_name;
  if (typeof name !== "string" || !name) throw new Error("no tool is named");
  const { ServerName, ToolName } = name === "call_mcp_tool" ? call.toolCall.args : {};
  const isMcp = name === "call_mcp_tool" || name.startsWith("mcp__");
  if (!isMcp) return { tool: name };
  const [, server, tool] = name === "call_mcp_tool" ? [name, ServerName, ToolName] : (/^mcp__(.+?)__(.+)$/.exec(name) ?? []);
  if (![server, tool].every((part) => typeof part === "string" && part.trim())) throw new Error("no MCP tool is named");
  return { server, tool };
}

/** Whether a file tool writes only the result file of an orchestrator of the queue, which ends its run with it (`sealedLaunch`). */
function isResult(call) {
  const file = process.env.MODEL_ROUTER_SEAL_RESULT;
  if (!file || !path.isAbsolute(file)) return false;
  const real = (name) => physical(path.resolve(name)).toLowerCase();
  const targets = [...written(call, process.argv[2])];
  return targets.length > 0 && targets.every(({ target, cwd }) => typeof target === "string" && real(path.resolve(cwd, target)) === real(file));
}

/** What the seal refuses of the call, by its name: commands, and file tools that write. null = it may run. */
function sealed(call) {
  const { server, tool } = named(call);
  const { tools, writes, mcp } = lists();
  if (server === undefined) return tools.includes(tool) || (writes.includes(tool) && !isResult(call)) ? tool : null;
  const blocked = Object.entries(mcp).find(([key]) => plain(key) === plain(server))?.[1];
  return blocked === "all" || blocked?.includes(tool) ? tool : null;
}

/**
 * What is refused while a card of PAS waits for the user's answer: every command and every write, and of MCP servers all but
 * what PAS says only reads. PAS gives each session of a worker `PAS_QUESTION_SCOPE` when it opens (its `server/question-guard.ts`):
 * its cards, the session with those it works for, those reads, and what to say. The cards are read at each call, so the
 * answer of the user lets the session go on at once.
 */
async function waiting(call, { db: file, ids, reads }) {
  const { server, tool } = named(call);
  const { tools, writes } = lists();
  if (server === undefined ? !tools.includes(tool) && !writes.includes(tool) : new RegExp(reads).test(tool)) return null;
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true, timeout: 2000 });
  try {
    // The card a session is at: the newest that is not closed, those put aside last.
    const asks = db.prepare(`SELECT EXISTS (SELECT 1 FROM pas_card_questions WHERE answer IS NULL AND withdrawn_at IS NULL AND card_id =
      (SELECT id FROM pas_cards WHERE assignee_agent_id = ? AND status NOT IN ('done','cancelled') ORDER BY status = 'on_hold', number DESC LIMIT 1)) asks`);
    return ids.some((id) => asks.get(id).asks) ? tool : null;
  } finally {
    db.close();
  }
}
// Node says of its SQLite that it is new, and a provider would show that as an error of the hook.
process.removeAllListeners("warning");

let input = "";
for await (const chunk of process.stdin) input += chunk;

let tool = null;
if (process.env.MODEL_ROUTER_SEAL === "1") {
  try {
    tool = sealed(JSON.parse(input));
  } catch (err) {
    tool = `unreadable call, ${err instanceof Error ? err.message : err}`;
  }
  // Only `npm run try-mode` names a file: Paseo shows nothing of a call that Codex blocks. What goes wrong here changes no answer.
  try {
    if (process.env.MODEL_ROUTER_SEAL_LOG) appendFileSync(process.env.MODEL_ROUTER_SEAL_LOG, `${JSON.stringify({ refused: tool, call: input })}\n`);
  } catch {}
}
let reason = `[orche-seal: ${tool}] An orchestrator runs no commands or code and writes no files, by any tool. Hand the work to another session, or report back.`;
if (tool === null && process.env.PAS_QUESTION_SCOPE) {
  let why = "Whether the card waits for the user's answer cannot be read.";
  try {
    const scope = JSON.parse(process.env.PAS_QUESTION_SCOPE);
    tool = await waiting(JSON.parse(input), scope);
    why = scope.why;
  } catch (err) {
    tool = `unreadable, ${err instanceof Error ? err.message : err}`;
  }
  reason = `[pas-question: ${tool}] ${why}`;
}
if (tool === null) {
  let call;
  try {
    call = JSON.parse(input);
  } catch {
    // Keep the existing handling of unreadable calls outside the seal and PAS.
  }
  if (bootWrite(call, process.argv[2])) {
    tool = "boot-drive";
    reason = "[boot-drive] C: is the boot drive. Write to Z: instead.";
  } else if (liveWrite(call, process.argv[2])) {
    tool = "live-data";
    reason = LIVE_DATA;
  }
}
if (isAntigravity) {
  console.log(JSON.stringify(tool === null ? {} : { decision: "deny", reason }));
} else if (tool !== null) {
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
}
