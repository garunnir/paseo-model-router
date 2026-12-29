// The seal on orchestrators, as Claude Code, Codex and Antigravity run it before each tool call: `node pre-tool-use.mjs
// <claude|codex|antigravity>`, named in the user's own settings of each (AGENTS.md). It says nothing about a session without
// the mark that `server/work/seal.ts` puts in its environment. What is refused is in `server/work/sealed-tools.json`, which
// OpenCode is given as permissions instead. In a marked session, a call it cannot read is refused.

import { appendFileSync, readFileSync } from "node:fs";

const isAntigravity = process.argv[2] === "antigravity";

/**
 * Codex writes `-` as `_` in the name of a server. Antigravity adds `_` and 8 hex digits to that of a session's own server
 * when its global settings name one the same (`blender_91e21b0c`, agy 1.6.4).
 */
const plain = (server) => server.toLowerCase().replaceAll("-", "_").replace(/_[0-9a-f]{8}$/, "");

/** What is refused of the call, by its name; null = it may run. */
function refused(call) {
  const name = isAntigravity ? call.toolCall.name : call.tool_name;
  if (typeof name !== "string" || !name) throw new Error("no tool is named");
  const { tools, mcp } = JSON.parse(readFileSync(new URL("../server/work/sealed-tools.json", import.meta.url), "utf8"));
  if (tools.includes(name)) return name;
  const { ServerName, ToolName } = name === "call_mcp_tool" ? call.toolCall.args : {};
  const isMcp = name === "call_mcp_tool" || name.startsWith("mcp__");
  if (!isMcp) return null;
  const [, server, tool] = name === "call_mcp_tool" ? [name, ServerName, ToolName] : (/^mcp__(.+?)__(.+)$/.exec(name) ?? []);
  if (![server, tool].every((part) => typeof part === "string" && part.trim())) throw new Error("no MCP tool is named");
  const blocked = Object.entries(mcp).find(([key]) => plain(key) === plain(server))?.[1];
  return blocked === "all" || blocked?.includes(tool) ? tool : null;
}

let input = "";
for await (const chunk of process.stdin) input += chunk;

let tool = null;
if (process.env.MODEL_ROUTER_SEAL === "1") {
  try {
    tool = refused(JSON.parse(input));
  } catch (err) {
    tool = `unreadable call, ${err instanceof Error ? err.message : err}`;
  }
  // Only `npm run try-mode` names a file: Paseo shows nothing of a call that Codex blocks. What goes wrong here changes no answer.
  try {
    if (process.env.MODEL_ROUTER_SEAL_LOG) appendFileSync(process.env.MODEL_ROUTER_SEAL_LOG, `${JSON.stringify({ refused: tool, call: input })}\n`);
  } catch {}
}
const reason = `[orche-seal: ${tool}] An orchestrator runs no commands or code, by any tool. Hand the work to another session, or report back.`;
if (isAntigravity) {
  console.log(JSON.stringify(tool === null ? {} : { decision: "deny", reason }));
} else if (tool !== null) {
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
}
