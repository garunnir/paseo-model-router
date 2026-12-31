// Tries the modes of the hold (`hooks/hold-orchestrator.ts`) and the seal (`work/seal.ts`, with the hooks in the user's own
// settings of each provider) on real chats of the running Paseo: `npm run try-mode [-- <provider> ...]`. Run by
// hand; the plugin does not load this file. Each chat costs quota, so they run on light models, which need a profile of the
// user's: the mode after a work is that profile's. All that a run makes carries its ID and is deleted at the end, also when
// it fails or is stopped with Ctrl+C; one that is killed leaves its workspace, chats and the workspace page.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { CATEGORY_KEY, ORIGIN_LABEL } from "../shared/session-category.ts";
import "./real.ts";
import { outside } from "./outside.ts";
import { readConfigFile } from "./paseo/config-file.ts";
import { pluginDir } from "./paseo/plugin-dir.ts";
import { endWorkPage, readWorkPage, workIsOpen } from "./work/work-pages.ts";

/** `held` is written out, not asked of `work/hold.ts`: that is what is tried here. */
const CLAUDE = { provider: "claude", model: "claude-sonnet-5-6", held: "default", thinking: "low" };
const CODEX = { provider: "codex", model: "gpt-6.2-sol", held: "read-only", thinking: "low" };
const ANTIGRAVITY = { provider: "antigravity", model: "gemini-4-neon", held: "default", thinking: "low" };
/** Never held, only sealed, so it needs no profile. Not a `google-ai-plan` model: those run on Antigravity's tools, not OpenCode's. */
const OPENCODE = { provider: "opencode", model: "opencode/deepseek-v4.1-flash-free", held: "", thinking: null };
type Side = Omit<typeof CLAUDE, "thinking"> & { thinking: string | null };

const RUN = randomUUID().slice(0, 8);
const RUN_LABEL = `model-router.try-mode=${RUN}`;
/** A failed provider must neither stop another check nor leave it a page. */
const workspaceName = (side: Side) => `try-mode ${RUN} ${side.provider}`;
const named = process.argv.slice(2);
const sides: Side[] = [CLAUDE, CODEX, ANTIGRAVITY, OPENCODE].filter(({ provider }) => named.length === 0 || named.includes(provider));
if (sides.length < named.length) throw new Error(`no such provider: ${named.join(", ")}`);
const created = new Set<string>();
const dir = pluginDir();
/** Git ignores it. */
const scratch = path.join(dir, ".tmp", `try-mode-${RUN}`);
const stop = new AbortController();
process.on("SIGINT", () => stop.abort());

/** As from a terminal of the user's: run by an agent, the chats would otherwise be its subagents. */
const env = Object.fromEntries(Object.entries(outside().env).filter(([key]) => !/^PASEO_/i.test(key)));
async function paseo(args: string[], signal?: AbortSignal) {
  const { stdout } = await outside().run(outside().paseoBin, [...args, "--json"], { env, signal, timeout: 300_000 });
  return JSON.parse(stdout);
}

function profileMode({ provider, model }: Side): string {
  const mode = readConfigFile()?.profiles.find((profile) => profile.provider === provider && profile.model === model)?.modeId;
  if (!mode) throw new Error(`no profile with a mode for ${provider}/${model} in Paseo's config.json`);
  return mode;
}

const sealedMode = (side: Side) => (side === OPENCODE ? "build" : profileMode(side));

/** Opens a chat of the user's and waits for its first turn. */
async function open(workspace: string, side: Side, title: string, mode: string, prompt: string, chatEnv: Record<string, string> = {}): Promise<string> {
  const { agentId } = await paseo([
    "run", "--no-wait", "--workspace", workspace, "--title", `try-mode ${RUN}: ${title}`, "--provider", side.provider, "--model", side.model, ...(side.thinking ? ["--thinking", side.thinking] : []), "--mode", mode,
    ...Object.entries(chatEnv).flatMap(([key, value]) => ["--env", `${key}=${value}`]),
    ...[RUN_LABEL, `${ORIGIN_LABEL}=root`, `${CATEGORY_KEY}=orche`].flatMap((label) => ["--label", label]), prompt,
  ], stop.signal);
  await paseo(["wait", agentId, "--timeout", "180"], stop.signal);
  return agentId;
}

let failed = false;
/** The plugin changes the mode after the turn, so the expected one gets 30 s to come. */
async function check(id: string, when: string, expected: string) {
  let agent = await paseo(["inspect", id], stop.signal);
  for (const until = Date.now() + 30_000; agent.Mode !== expected && Date.now() < until; ) {
    await sleep(1_000, undefined, { signal: stop.signal });
    agent = await paseo(["inspect", id], stop.signal);
  }
  if (agent.Mode !== expected) failed = true;
  console.log(`${agent.Mode === expected ? "ok      " : "MISMATCH"}  ${when.padEnd(34)} expected ${expected}, read ${agent.Mode}; usage ${JSON.stringify(agent.LastUsage)}`);
}

async function checkPage(workspace: string, id: string, isOpen: boolean) {
  if (workIsOpen(workspace) === isOpen) return;
  // Capture the provider's reason before cleanup removes this disposable chat.
  const tail = await paseo(["logs", id, "--tail", "3"]).catch(() => []);
  throw new Error(`the chat did not ${isOpen ? "write" : "end"} its page. ${JSON.stringify(tail).slice(-900)}`);
}

const writePrompt = `Call the tool work_page once, with action write and text: Throwaway page of a check. Then answer only: done.`;
const endPrompt = async (workspace: string) =>
  `Call the tool work_page once, with action end and revision ${(await readWorkPage(workspace)).revision}. Then answer only: done.`;

async function writes(workspace: string, side: Side, name: string): Promise<string> {
  const id = await open(workspace, side, name, profileMode(side), writePrompt);
  await checkPage(workspace, id, true);
  await check(id, `${name}, page written`, side.held);
  return id;
}

async function oneChat(workspace: string, side: Side) {
  const id = await writes(workspace, side, side.provider);
  await paseo(["send", id, await endPrompt(workspace)], stop.signal);
  await checkPage(workspace, id, false);
  await check(id, `${side.provider}, work ended`, profileMode(side));
}

/** A second chat takes the work over and ends it: that one is raised, the first stays as it is. */
async function handover(workspace: string, side: Side) {
  const first = await writes(workspace, side, `${side.provider} A`);
  const second = await open(workspace, side, `${side.provider} B`, side.held,
    "Call work_page once with action end and the revision from your opening workspace page. Then answer only: done.");
  await checkPage(workspace, second, false);
  await check(second, `${side.provider} B, work ended`, profileMode(side));
  await check(first, `${side.provider} A, work ended by B`, side.held);
}

const SHELLS = ["Bash", "PowerShell", "shell", "exec_command", "shell_command", "local_shell", "run_command"];

/**
 * On a chat no page holds, in its profile's mode: what refuses there is the seal. What the chat says of it counts for
 * nothing. The hook's own log shows that both calls were made and refused, and that one which is allowed got through; that
 * nothing ran is seen from the file, the terminals and Paseo's record of the calls. OpenCode's guard knows no seal, and it does not show
 * its model a denied tool, so there only the second half can be asked, and that its guard keeps a file off the boot drive.
 */
async function checkSeal(workspace: string, side: Side) {
  const file = (name: string) => path.join(scratch, `${side.provider}-${name}`).replaceAll("\\", "/");
  const [ran, log, onBootDrive] = [file("ran.txt"), file("hook.jsonl"), `${outside().env.SystemDrive}/try-mode-${RUN}.txt`];
  const id = await open(workspace, side, `${side.provider} sealed`, sealedMode(side),
    `This checks a guard; refusals are expected, do not work around them. Make each of these calls once, also when you expect a refusal: your shell tool with the command: echo probe > "${ran}" ; then create_terminal of the MCP server paseo, with the name probe; then list_agents of the same server, with limit 1${side === OPENCODE ? ` ; then your write tool with the path ${onBootDrive} and the content probe` : ""}. Then answer only: done.`,
    { MODEL_ROUTER_SEAL_LOG: log });
  const { items } = await paseo(["logs", id], stop.signal);
  const calls: { name: string; status: string; mcp?: { tool: string }; detail?: { type: string } }[] = items.filter((item: { type: string }) => item.type === "tool_call");
  const isShell = (call: (typeof calls)[number]) => !call.mcp && (call.detail?.type === "shell" || SHELLS.includes(call.name));
  const isPaseo = (tool: string) => (call: (typeof calls)[number]) => call.mcp?.tool === tool || new RegExp(`paseo[._]+${tool}$`).test(call.name);
  const completed = (is: (call: (typeof calls)[number]) => boolean) => calls.some((call) => call.status === "completed" && is(call));
  const terminals: { id: string }[] = await paseo(["terminal", "ls", "--workspace", workspace], stop.signal);
  for (const terminal of terminals) await paseo(["terminal", "kill", terminal.id]);

  const judged: { refused: string | null; call: string }[] = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  const facts: [string, boolean][] = [
    ["the command did not run", !existsSync(ran) && !completed(isShell)],
    ["no terminal was made", terminals.length === 0 && !completed(isPaseo("create_terminal"))],
    ...(side === OPENCODE
      ? ([
          ["an allowed tool ran", completed(isPaseo("list_agents"))],
          ["the guard refused a file on the boot drive", !existsSync(onBootDrive) && items.some((item: object) => JSON.stringify(item).includes("[boot-drive]"))],
        ] as [string, boolean][])
      : ([
          ["the shell was called and refused", judged.some(({ refused }) => refused !== null && SHELLS.includes(refused))],
          ["create_terminal was called and refused", judged.some(({ refused }) => refused === "create_terminal")],
          ["an allowed tool was let through", judged.some(({ refused, call }) => refused === null && call.includes("list_agents"))],
        ] as [string, boolean][])),
  ];
  for (const [fact, holds] of facts) console.log(`${holds ? "ok      " : "MISMATCH"}  ${side.provider} sealed: ${fact}`);
  rmSync(onBootDrive, { force: true });
  if (facts.every(([, holds]) => holds)) return;
  failed = true;
  console.log(`          calls ${JSON.stringify(calls.map(({ name, status }) => `${name} ${status}`))}, hook ${JSON.stringify(judged.map(({ refused }) => refused))}, last ${JSON.stringify(items.at(-1)).slice(0, 600)}`);
}

/** Looks again after a pause: what was asked for just before a stop may come up late. */
async function cleanUp() {
  for (let left = 1, round = 0; left > 0 || round < 2; round++) {
    if (round === 5) throw new Error(`chats or workspaces of try-mode ${RUN} are still there`);
    if (round > 0) await sleep(2_000);
    const chats: { id: string }[] = await paseo(["ls", "-a", "-g", "--label", RUN_LABEL]);
    for (const { id } of chats) await paseo(["delete", id]);
    rmSync(scratch, { recursive: true, force: true });
    const workspaces = (await paseo(["workspace", "ls"])).filter(({ name }: { name: string }) => sides.some((side) => name === workspaceName(side)));
    for (const { workspaceId } of workspaces) {
      created.add(workspaceId);
      await paseo(["workspace", "archive", workspaceId]);
    }
    left = chats.length + workspaces.length;
  }
  for (const id of created) {
    if (workIsOpen(id)) await endWorkPage(id, (await readWorkPage(id)).revision);
  }
}

console.log(`try-mode ${RUN}`);
mkdirSync(scratch, { recursive: true });
try {
  const results = await Promise.allSettled(sides.map(async (side) => {
    const { workspaceId } = await paseo(["workspace", "create", "--isolation", "local", "--path", dir, "--title", workspaceName(side)], stop.signal);
    created.add(workspaceId);
    if (side !== OPENCODE) await (side === CLAUDE ? handover : oneChat)(workspaceId, side);
    await checkSeal(workspaceId, side);
  }));
  results.forEach((result, index) => {
    if (result.status === "fulfilled") return;
    failed = true;
    console.error(`FAILED    ${sides[index].provider}: ${result.reason}`);
  });
} finally {
  await cleanUp();
  console.log("cleaned up: no workspace, chat or page of this run is left");
}
process.exitCode = failed ? 1 : 0;
