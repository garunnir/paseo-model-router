// Tries the modes of the hold (`hooks/hold-orchestrator.ts`) on real chats of the running Paseo: `npm run try-mode`. Run by
// hand; the plugin does not load this file. Each chat costs quota, so they run on light models, which need a profile of the
// user's: the mode after a work is that profile's. All that a run makes carries its ID and is deleted at the end, also when
// it fails or is stopped with Ctrl+C; one that is killed leaves its workspace, chats and the workspace page.

import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { CATEGORY_KEY, ORIGIN_LABEL } from "../shared/session-category.ts";
import "./real.ts";
import { outside } from "./outside.ts";
import { readConfigFile } from "./paseo/config-file.ts";
import { pluginDir } from "./paseo/plugin-dir.ts";
import { endWorkPage, readWorkPage, workIsOpen } from "./work/work-pages.ts";

/** `held` is written out, not asked of `work/hold.ts`: that is what is tried here. */
const CLAUDE = { provider: "claude", model: "claude-sonnet-5-6", held: "default" };
const CODEX = { provider: "codex", model: "gpt-6.2-sol", held: "read-only" };
const ANTIGRAVITY = { provider: "antigravity", model: "claude-sonnet-5-5", held: "default" };
type Side = typeof CLAUDE;

const RUN = randomUUID().slice(0, 8);
const RUN_LABEL = `model-router.try-mode=${RUN}`;
/** A failed provider must neither stop another check nor leave it a page. */
const workspaceName = (side: Side) => `try-mode ${RUN} ${side.provider}`;
const sides = [CLAUDE, CODEX, ANTIGRAVITY];
const created = new Set<string>();
const dir = pluginDir();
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

/** Opens a chat of the user's and waits for its first turn. */
async function open(workspace: string, side: Side, title: string, mode: string, prompt: string): Promise<string> {
  const { agentId } = await paseo([
    "run", "--no-wait", "--workspace", workspace, "--title", `try-mode ${RUN}: ${title}`, "--provider", side.provider, "--model", side.model, "--thinking", "low", "--mode", mode,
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

/** Looks again after a pause: what was asked for just before a stop may come up late. */
async function cleanUp() {
  for (let left = 1, round = 0; left > 0 || round < 2; round++) {
    if (round === 5) throw new Error(`chats or workspaces of try-mode ${RUN} are still there`);
    if (round > 0) await sleep(2_000);
    const chats: { id: string }[] = await paseo(["ls", "-a", "-g", "--label", RUN_LABEL]);
    for (const { id } of chats) await paseo(["delete", id]);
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
try {
  const results = await Promise.allSettled(sides.map(async (side) => {
    const { workspaceId } = await paseo(["workspace", "create", "--isolation", "local", "--path", dir, "--title", workspaceName(side)], stop.signal);
    created.add(workspaceId);
    await (side === CLAUDE ? handover : oneChat)(workspaceId, side);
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
