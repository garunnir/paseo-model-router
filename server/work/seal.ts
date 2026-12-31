// The seal on orchestrators: an `orche` session runs no commands or code and, but on OpenCode, writes no files with a file tool,
// whatever its mode and with or without a work page.
// What it may not call is in `sealed-tools.json`. Claude, Codex and Antigravity ask `seal/pre-tool-use.mjs` before each call,
// which refuses only in a session with the mark set here. OpenCode gets the same list in its settings, as its hook
// (`seal/opencode-guard.mjs`) runs in a server that sessions share, and does not know the mark.

import { access } from "node:fs/promises";
import path from "node:path";
import type { PluginHooks } from "@getpaseo/plugin/server";
import blocked from "./sealed-tools.json" with { type: "json" };
import { QUEUE_WORKER_LABEL, type SessionFacts, sessionAudience, sessionCategory } from "../../shared/session-category.ts";
import { outside } from "../outside.ts";
import { pluginDir } from "../paseo/plugin-dir.ts";

type OpenRequest = PluginHooks["agent.open.before"]["request"];

const MARK = "MODEL_ROUTER_SEAL";
/** The one file a sealed session of the queue may write, with its full path: it ends with that (`runsRoot` and `result_check` of the queue's plugin). */
const RESULT = "MODEL_ROUTER_SEAL_RESULT";
const NAME = /^[a-z0-9][a-z0-9._-]*$/i;
const CONFIG = "OPENCODE_CONFIG_CONTENT";

/** The queue's orchestrators and those that only read too. A session Paseo runs for itself counts as `orche` by default, and is none. */
export const isSealed = (session: SessionFacts): boolean => sessionAudience(session) !== "none" && sessionCategory(session) === "orche";

/**
 * By OpenCode's names: `shell`, and `<server>_<tool>` for a tool of an MCP server. `?` = any one character, as a server is
 * written with `-` or `_`.
 */
const DENIED: readonly string[] = [
  "shell",
  ...Object.entries(blocked.mcp).flatMap(([server, tools]) => (typeof tools === "string" ? ["*"] : tools).map((tool) => `${server.replace(/[-_]/g, "?")}_${tool}`)),
];

function listIn(config: Record<string, unknown>, key: string): unknown[] {
  const list = config[key] ?? [];
  if (!Array.isArray(list)) throw new Error(`${CONFIG}: \`${key}\` is no list, so the session cannot be sealed`);
  return list;
}

/**
 * The settings with the denials after what is there, as the last that fits wins (OpenCode 2.6.6). `permissions` takes the
 * tools out of the model's sight, but the rules of a project's own agent and of the session come after them. `policies` go
 * above all of those and refuse the call; only a policy that allows it in the project's or the user's own files goes above
 * them. Older rules under `permission` are read as if they stood first in `permissions`.
 * Throws on settings it cannot read, so that the session does not open unsealed.
 */
function withDenials(own: string | undefined): string {
  const config: unknown = own?.trim() ? JSON.parse(own) : {};
  if (typeof config !== "object" || config === null || Array.isArray(config)) throw new Error(`${CONFIG} is no JSON object, so the session cannot be sealed`);
  const settings = config as Record<string, unknown>;
  return JSON.stringify({
    ...settings,
    permissions: [...listIn(settings, "permissions"), ...DENIED.map((action) => ({ action, resource: "*", effect: "deny" }))],
    policies: [...listIn(settings, "policies"), ...DENIED.map((action) => ({ action: "tool.use", resource: `${action}:*`, effect: "deny" }))],
  });
}

/** What the launch of a sealed session gets. Paseo saves none of it: a chat given another category opens without. */
export async function sealedLaunch({ provider, env, wrap, labels }: OpenRequest): Promise<Pick<OpenRequest, "env" | "wrap">> {
  const [run, sid] = [labels?.[QUEUE_WORKER_LABEL] ?? "", labels?.["sq.sid"] ?? ""];
  const marked = { ...env, [MARK]: "1", ...(NAME.test(run) && NAME.test(sid) ? { [RESULT]: path.join(outside().gameRepo, "Logs", "session-queue", run, `${sid}.result.json`) } : {}) };
  const isOpenCode = provider.toLowerCase() === "opencode";
  const script = path.join(pluginDir(), "seal", isOpenCode ? "exec-wrap.mjs" : "pre-tool-use.mjs");
  await access(script).catch((err) => {
    throw new Error(`[model-router] an orchestrator is not opened, as nothing would seal it: ${script} is not there`, { cause: err });
  });
  if (!isOpenCode) return { env: marked, wrap };
  // Set for the session, it takes the place of the one Paseo itself runs with.
  const settings = withDenials(env?.[CONFIG] ?? outside().env[CONFIG]);
  // OpenCode's sessions share one server, which has the environment of none of them. Behind a wrap Paseo starts one for this session.
  return { env: { ...marked, [CONFIG]: settings }, wrap: wrap ?? [outside().nodeBin, script] };
}
