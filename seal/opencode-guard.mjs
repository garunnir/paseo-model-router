// The guards of the boot drive and of live data for OpenCode, as a plugin of its v2 API (tried on 2.7.0): `sync-hooks.mjs` puts a
// file into `~/.config/opencode/plugins` that only passes this one on. Before a tool runs, OpenCode asks each plugin, and an error
// thrown then refuses the call. The seal is no work of this file: `server/work/seal.ts` gives OpenCode that as settings.
// The judge is `pre-tool-use.mjs` in a process of its own, as with the other providers: the server lives for days and is shared by
// all sessions, so in it the guards would keep old code and old answers about junctions, and a slow path would hold up everyone.

import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { absolute } from "./boot-drive.mjs";

const HOOK = fileURLToPath(new URL("pre-tool-use.mjs", import.meta.url));

/** The tools that write, by the names `written` knows. OpenCode itself takes `bash` for `shell`, maybe after this was asked. */
const TOOLS = { write: "Write", edit: "Edit", patch: "apply_patch", apply_patch: "apply_patch", shell: "shell", bash: "shell" };

/** A call as the hook reads it; null = the tool writes nothing the guards know. `directory` = the folder of the session. */
export function asHookCall({ tool, input }, directory) {
  const name = Object.hasOwn(TOOLS, tool.toLowerCase()) ? TOOLS[tool.toLowerCase()] : null;
  if (name === null) return null;
  if (name === "apply_patch") {
    const patch = typeof input === "string" ? input : input?.patchText ?? input?.patch;
    // OpenCode reads a header with blanks before it too.
    return { tool_name: name, tool_input: { patch: patch?.replace(/^[ \t]+(?=\*\*\* )/gm, "") }, cwd: directory };
  }
  const { workdir, cwd, ...rest } = input ?? {};
  const folder = workdir || cwd;
  return { tool_name: name, tool_input: rest, cwd: folder ? absolute(folder, directory) ?? folder : directory };
}

/** Why the call is refused; null = it may run. Rejects when the hook gives no answer. */
export function refusal(call, hook = HOOK) {
  // Of a server these marks say nothing about the session that calls.
  const { MODEL_ROUTER_SEAL, PAS_QUESTION_SCOPE, ...env } = process.env;
  return new Promise((resolve, reject) => {
    const child = execFile("node", [hook, "opencode"], { env, timeout: 30_000, windowsHide: true }, (error, stdout) => {
      if (error) return reject(error);
      try {
        resolve(stdout.trim() ? JSON.parse(stdout).hookSpecificOutput.permissionDecisionReason : null);
      } catch (unreadable) {
        reject(unreadable);
      }
    });
    // A process that ended before it read all is told by its exit code.
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(call));
  });
}

export default {
  id: "model-router-guard",
  async setup(ctx) {
    await ctx.tool.hook("execute.before", async (call) => {
      if (asHookCall(call, "") === null) return;
      // `ctx.location` is that of the project the plugin was loaded for, a session may be in a folder of its own.
      const session = await ctx.session.get({ sessionID: call.sessionID }).catch(() => null);
      const reason = await refusal(asHookCall(call, session?.location?.directory ?? ctx.location?.directory)).catch((error) =>
        // As on Claude: without an answer the tool is blocked.
        `[model-router] The guard of the boot drive and live data gave no answer, so this call is refused. Tell the user. ${error.message}`);
      if (reason !== null) throw new Error(reason);
    });
  },
};
