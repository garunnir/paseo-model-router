// The hooks as Paseo calls them, through a fake server context. No daemon, no real ~/.paseo: all that is outside the plugin is a folder of the test's own.

import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import fsPromises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { DEFAULT_ROUTER_SETTINGS, ROUTER_SETTINGS_VERSION, ruleLists, type RouterSettings } from "../shared/policy.ts";
import { PreviewSnapshotSchema } from "../shared/route.ts";
import { startBackgroundJobs } from "./background-jobs.ts";
import { cliAnswer } from "./cli-answer.ts";
import { pendingSwitches } from "./pending-switch.ts";
import { outside } from "./outside.ts";
import { startPlugin } from "./plugin.ts";
import { outsideRepositories, testOutside } from "./test-folder.ts";
import { projectId } from "./work/work-pages.ts";

const { home, asked } = testOutside();
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const installedFrom = (dir: string, paseoHome = home) => writeFileSync(path.join(paseoHome, "config.json"), JSON.stringify({ plugins: { "model-router": { path: dir } } }));
// The plugin reads its own texts from the folder it is installed from.
const INSTALLED = path.join(home, "plugin");
for (const part of ["prompts", "rules", "seal"]) cpSync(path.join(ROOT, part), path.join(INSTALLED, part), { recursive: true });
installedFrom(INSTALLED);
const memoryFile = path.join(home, "plugin-data", "model-router", "memory.json");

const PROFILES = [
  { id: "opus", name: "Opus", provider: "claude", model: "claude-opus-5-6", modeId: "auto", thinkingOptionId: "high" },
  { id: "neon", name: "Neon", provider: "antigravity", model: "gemini-4-neon", modeId: "full-access", options: { fast: true } },
  { id: "astra", name: "Astra", provider: "codex", model: "gpt-6.3-astra", modeId: "full-access" },
];

const report = (providerId: string, windowId: string, remainingPct: number) => ({
  providerId, status: "available", fetchedAt: new Date().toISOString(), windows: [{ id: windowId, label: windowId, remainingPct }],
});

interface World {
  policy?: Partial<RouterSettings> | "unreadable";
  staff?: Record<string, { nickname: string }>;
  left?: { claude?: number; gemini?: number; codex?: number };
  /** The chat's record; "unreadable" = the daemon neither gives nor changes it. */
  agent?: Record<string, unknown> | "unreadable";
  /** The chat's messages, as [clientMessageId, text], oldest first; "unreadable" = the daemon does not give them. */
  messages?: [string | undefined, string][] | "unreadable" | "never";
  /** Waited for before the messages are given. */
  beforeMessages?: () => Promise<void>;
  /** Explicit timeline entries (including `tool_call` heartbeats/agent_finished and `turnId`), oldest first. */
  timeline?: Array<{ turnId?: string; item: Record<string, unknown> }>;
  /** Paseo does not answer for its config. */
  daemon?: "down";
}

/** Of every plugin a test started. */
const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  mock.restoreAll();
  rmSync(memoryFile, { force: true });
});

function start(world: World) {
  const errors = mock.method(console, "error", () => {}).mock;
  const hooks: Record<string, ((event: any, context: any) => Promise<any>)[]> = {};
  const handlers: Record<string, (input: any, context: any) => Promise<any>> = {};
  const notes: { title: string; key: string }[] = [];
  const rows: any[] = [];
  let revision = 1;
  const stored = (id: string) => {
    if (id === "roster") return { status: "ready", values: { staff: world.staff ?? {} }, revision: "1" };
    if (world.policy === "unreadable") return { status: "invalid", error: "broken" };
    const values = { ...DEFAULT_ROUTER_SETTINGS, blockedProviders: [], profileModelsOnly: false, ...world.policy };
    return { status: "ready", values, revision: String(revision) };
  };
  const told: Record<string, ((state: unknown) => void)[]> = {};
  let whileUsageIsRead: (() => void) | undefined;
  const paseo = {
    config: {
      get: async () => {
        if (world.daemon === "down") throw new Error("the daemon does not answer");
        return { config: { agentProfiles: PROFILES, providers: {} } };
      },
    },
    providers: {
      listAvailable: async () => ({ providers: [] }),
      listUsage: async () => {
        whileUsageIsRead?.();
        whileUsageIsRead = undefined;
        return {
          providers: [
            report("claude", "weekly", world.left?.claude ?? 80),
            report("antigravity", "gemini-weekly", world.left?.gemini ?? 80),
            report("codex", "weekly", world.left?.codex ?? 80),
          ],
        };
      },
    },
    projects: { list: async () => ({ projects: [] }) },
    agents: { ref: (agentId: string) => ({ timeline: {
      refetch: async (opts?: { direction?: string; limit?: number; wholeTurns?: boolean }) => {
        await world.beforeMessages?.();
        if (world.messages === "unreadable") throw new Error("no timeline");
        if (world.messages === "never") return new Promise<never>(() => {});
        const all = world.timeline
          ? [...world.timeline]
          : [
              { turnId: "t0", item: { type: "assistant_message", text: "앞으로 짧게" } },
              ...(world.messages ?? []).map(([clientMessageId, text], idx) => ({
                turnId: `t${idx + 1}`,
                item: { type: "user_message", text, clientMessageId },
              })),
            ];
        if (opts?.direction === "tail" && opts.limit !== undefined) {
          let startIdx = Math.max(0, all.length - opts.limit);
          if (opts.wholeTurns && startIdx < all.length) {
            const boundaryTurn = all[startIdx]?.turnId;
            if (boundaryTurn !== undefined) {
              while (startIdx > 0 && all[startIdx - 1]?.turnId === boundaryTurn) startIdx -= 1;
            }
          }
          return { entries: all.slice(startIdx) };
        }
        return { entries: all };
      },
      append: async (item: any) => void rows.push({ agentId, ...item }),
    }, refresh: async () => {
      if (world.agent === "unreadable") throw new Error("no record");
      return { agent: { workspaceId: "stairs", status: "idle", model: "claude-opus-5-6", labels: {}, ...world.agent } };
    }, setMetadata: async (patch: object) => {
      if (world.agent === "unreadable") throw new Error("no record");
      world.agent = { ...world.agent, metadata: { ...(world.agent?.metadata as object), ...patch } };
    } }) },
  };
  stops.push(startPlugin({
    registerSettings: ({ id }: { id: string }) => ({
      read: async () => stored(id),
      subscribe: (listener: (state: unknown) => void) => ((told[id] ??= []).push(listener), () => {}),
    }),
    handle: (contract: { name: string }, handler: any) => void (handlers[contract.name] = handler),
    addHook: (name: string, hook: any) => {
      (hooks[name] ??= []).push(hook);
      return () => {};
    },
    notifications: { send: async (note: any) => void notes.push(note) },
  } as any));
  /** Runs a "before" hook chain: each hook gets what the one ahead of it returned. */
  const chain = async (name: string, request: any) => {
    for (const hook of hooks[name]) request = (await hook({ request }, { paseo })) ?? request;
    return request;
  };
  return {
    paseo,
    notes,
    /** What was put in a chat, in order. */
    rows,
    errors: () => errors.calls.map((call) => call.arguments.join(" ")).filter((line) => !line.includes("picker model sync")),
    open: (request: object = {}) => chain("agent.open.before", { purpose: "interactive", reason: "create", provider: "claude", agentId: "a", workspaceId: "stairs", cwd: home, tools: [], ...request }),
    create: (config: object, rest: object = {}) => chain("agent.create.before", { config: { provider: "claude", ...config }, ...rest }),
    turnEnds: async (agent: object = {}, outcome = "completed") => {
      // The move reads from the record whether the chat is still on the provider its turn ran on.
      if (world.agent !== "unreadable") world.agent = { provider: "claude", ...world.agent };
      const event = { agent: { id: "a", provider: "claude", workspaceId: "stairs", ...agent }, outcome: { kind: outcome } };
      for (const hook of hooks["agent.turn.after"]) await hook(event, { paseo });
    },
    call: (name: string, input: object) => handlers[name](input, { paseo }),
    /** The user saves the policy while the plugin next waits for the usage; Paseo tells the plugin within the save. */
    savesWhileUsageIsRead(policy: Partial<RouterSettings>) {
      whileUsageIsRead = () => {
        world.policy = { ...(world.policy as object), ...policy };
        revision += 1;
        for (const listener of told.policy) listener(stored("policy"));
      };
    },
    whileUsageIsRead: (act: () => void) => void (whileUsageIsRead = act),
    async pick(input: object) {
      const { tools } = await this.open();
      return tools[0].execute({ role: "primary", count: 1, ...input }, { paseo, agent: { id: "a", provider: "claude", workspaceId: "stairs" } });
    },
    /** The agent calls `remember_instruction`, in the chat of these messages. */
    async remember(input: object, cwd = outsideRepositories()) {
      const tool = (await this.open()).tools.find(({ name }: any) => name === "remember_instruction");
      const asked = tool.input.parse({ text: "답은 짧게", category: "dev", scope: "everywhere", ...input });
      return tool.execute(asked, { paseo, agent: { id: "a", provider: "claude", cwd } });
    },
    /** The agent calls `forget_instruction`, in the chat of these messages. */
    async forget(input: object, cwd = home) {
      const tool = (await this.open()).tools.find(({ name }: any) => name === "forget_instruction");
      const asked = tool.input.parse({ text: "답은 짧게", ...input });
      return tool.execute(asked, { paseo, agent: { id: "a", provider: "claude", cwd } });
    },
  };
}

describe("session open", () => {
  /** The heading of each text, in order. */
  const told = (request: any) => (request.appendSystemPrompt ?? []).map((text: string) => text.split(/[:(.]/)[0].trim());
  it("the user's chat gets the tools, the hint, the rules for its category, the nicknames and the memory", async () => {
    const plugin = start({ staff: { "claude-opus-5-6": { nickname: "칸나" } } });
    const request = await plugin.open();
    assert.deepEqual(request.tools.map((tool: any) => tool.name), ["pick_model", "remember_instruction", "forget_instruction", "work_page"]);
    assert.deepEqual(told(request), ["Model Router is active", "Session category", "Paseo interactive-session rules", "Rules for handing out work", "Staff nicknames the user gave to models", "Standing memory"]);
    assert.match(request.appendSystemPrompt[0], /Call `create_agent` with the `create_agent` input of the pick, unchanged.*Leave out `background`/);
    assert.match(request.appendSystemPrompt[3], /Hand over the goal, not the method/);
    assert.match(request.appendSystemPrompt[4], /`pick_model` knows them/);
    const art = await plugin.open({ metadata: { "model-router.category": "art" } });
    // Outside `dev` and `orche`: neither the engineering principles nor what is about handing out work, but the tool for it.
    assert.deepEqual(told(art), ["Session category", "Paseo interactive-session rules", "Standing memory"]);
    assert.deepEqual(art.tools.map((tool: any) => tool.name), ["pick_model", "remember_instruction", "forget_instruction"]);
  });
  it("a session that answers to another agent gets the text of its category, not the rules for the user's chats", async () => {
    const plugin = start({});
    const parent = { "paseo.parent-agent-id": "p" };
    const helper = await plugin.open({ labels: parent });
    assert.deepEqual(told(helper), ["Model Router is active", "Session category", "Rules for handing out work", "- Engineering principles", "Standing memory"]);
    // Nothing the user says reaches it, so it has nothing to record.
    assert.deepEqual(helper.tools.map((tool: any) => tool.name), ["pick_model"]);
    assert.deepEqual(told(await plugin.open({ background: true })), ["Model Router is active", "Session category", "- Engineering principles"]);
    const tab = await plugin.open({ labels: { ...parent, "model-router.origin": "root", "model-router.category": "orche" } });
    assert.deepEqual(told(tab).slice(2), ["Paseo interactive-session rules", "Rules for handing out work", "Standing memory"]);
  });
  it("a session picked only to read gets the principles to review by, and nothing about handing out work", async () => {
    const plugin = start({ staff: { "claude-opus-5-6": { nickname: "칸나" } } });
    const { labels } = (await plugin.pick({ role: "advisor", readOnly: true })).structuredContent;
    const reviewer = await plugin.open({ labels });
    assert.deepEqual(told(reviewer), ["Session category", "- Engineering principles", "Standing memory"]);
    assert.deepEqual(reviewer.tools, []);
  });
  it("a label mr that says nothing is logged, and does not keep the session from opening", async () => {
    const plugin = start({});
    assert.deepEqual((await plugin.open({ labels: { "paseo.parent-agent-id": "p", mr: "dev:boss" } })).tools.map((tool: any) => tool.name), ["pick_model"]);
    assert.match(plugin.errors().join("\n"), /label mr of .* does not count: dev:boss/);
    const reader = start({});
    assert.deepEqual((await reader.open({ labels: { mr: "dev:reader" } })).tools, []);
    assert.doesNotMatch(reader.errors().join("\n"), /label mr/);
  });
  it("a chat moved to another provider opens with the rules of the model it is moved to, once", async () => {
    // As Paseo opens it: a new session, while the record names the old model and the metadata the first one.
    const move = { reason: "create", provider: "claude", metadata: { "model-router.createdModel": "gemini-4-neon" } };
    const hasRules = async (plugin: ReturnType<typeof start>, request: object = move) => /^Working rules for Claude Opus 5$/.test(told(await plugin.open(request))[0]);
    const plugin = start({ agent: { provider: "antigravity", model: "gemini-4-neon" } });
    assert.equal(await hasRules(plugin), false);
    const expected = () => pendingSwitches.expect("a", "claude", "claude-opus-5-6");
    expected();
    // Not the session it is moved to: another chat, the old provider's session reopened, a history open.
    for (const other of [{ ...move, agentId: "b" }, { ...move, provider: "antigravity", reason: "resume" }, { ...move, purpose: "history" }]) assert.equal(await hasRules(plugin, other), false);
    assert.equal(await hasRules(plugin), true);
    assert.equal(await hasRules(plugin), false);
    // The chat went to a third provider instead: the move is behind it.
    expected();
    assert.equal(await hasRules(plugin, { ...move, provider: "codex" }), false);
    assert.equal(await hasRules(plugin), false);
    mock.restoreAll();
    expected();
    assert.equal(await hasRules(start({ agent: "unreadable" })), true);
  });
  it("a session Paseo runs for itself, such as the one that names a branch, is in no workspace and is given nothing", async () => {
    const { tools, appendSystemPrompt } = await start({}).open({ workspaceId: null, background: false, labels: {}, metadata: {} });
    assert.deepEqual([tools, appendSystemPrompt], [[], undefined]);
  });
  it("a queue worker gets the engineering principles and no tool; a history open gets nothing", async () => {
    const plugin = start({});
    const worker = await plugin.open({ labels: { "sq.run": "1" }, appendSystemPrompt: ["the queue's own"] });
    assert.deepEqual(worker.tools, []);
    assert.deepEqual(told(worker), ["the queue's own", "- Engineering principles"]);
    const history = await plugin.open({ purpose: "history" });
    assert.deepEqual([history.tools, history.appendSystemPrompt], [[], undefined]);
  });
  it("the rules of the session's model come first, for every session but a history open; a model that cannot be looked up costs only them", async () => {
    const created = { metadata: { "model-router.createdModel": "claude-opus-5-6" } };
    const plugin = start({ agent: { provider: "claude" } });
    for (const [request, next] of [[{}, "Model Router is active"], [{ labels: { "sq.run": "1" } }, "- Engineering principles"], [{ workspaceId: null }, undefined]] as const) {
      const heads = told(await plugin.open(request));
      assert.match(heads[0], /^Working rules for Claude Opus 5$/);
      assert.equal(heads[1], next);
    }
    assert.equal((await plugin.open({ purpose: "history", ...created })).appendSystemPrompt, undefined);
    mock.restoreAll();
    const failing = start({ agent: "unreadable" });
    assert.equal(told(await failing.open(created))[0], "Model Router is active");
    assert.match(failing.errors().join(), /model rules skipped/);
  });
  /** The pieces of each kind, in order; `rules` = those of the session's model. */
  const PIECES: Record<string, string> = {
    "root dev": "rules hint category interactive delegation dev staff memory",
    "root art": "rules category interactive memory",
    "root writing": "rules category interactive memory",
    "root orche": "rules hint category interactive delegation staff memory",
    "delegated dev": "rules hint category delegation dev memory",
    "delegated art": "rules category memory",
    "delegated writing": "rules category memory",
    "delegated orche": "rules hint category memory",
    "reviewer dev": "rules category dev memory",
    "reviewer art": "rules category memory",
    "reviewer writing": "rules category memory",
    "reviewer orche": "rules category memory",
    "reader dev": "rules reader",
    "reader art": "rules reader",
    "reader writing": "rules reader",
    "reader orche": "rules reader",
    "helper dev": "rules hint category dev",
    "helper art": "rules category",
    "helper writing": "rules category",
    "helper orche": "rules hint category",
    "queue dev": "rules dev",
    "queue art": "rules dev",
    "queue writing": "rules dev",
    "queue orche": "rules hint dev",
    "none dev": "rules",
    "none art": "rules",
    "none writing": "rules",
    "none orche": "rules",
  };
  it("cli.ts --injection prints for every kind of session what the hook gives it, without a model and with one that has rules", async () => {
    const shop = path.join(home, "Shop3");
    mkdirSync(path.join(shop, ".git"), { recursive: true });
    const project = path.join(shop, ".git").replaceAll("\\", "/");
    const entries = ["dev", "art", "common"].map((category, index) => ({ id: `e${index}`, rev: 1, category, project: index ? null : process.platform === "win32" ? project.toLowerCase() : project, status: "active", text: `of ${category}`, source: { kind: "manual", at: "" } }));
    const memory = JSON.stringify({ version: 1, entries });
    const staff = { "claude-opus-5-6": { nickname: "칸나" } };
    // The CLI is told of another home than the plugin's, which holds nothing it could read meanwhile.
    const elsewhere = path.join(home, "elsewhere");
    const saved = path.join(elsewhere, "plugin-settings", "model-router");
    const memoryThere = path.join(elsewhere, path.relative(home, memoryFile));
    for (const dir of [saved, path.dirname(memoryThere), path.dirname(memoryFile)]) mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(saved, "roster.json"), JSON.stringify({ version: 1, values: { staff } }));
    const damaged = path.join(home, "damaged-plugin");
    for (const part of ["prompts", "seal"]) cpSync(path.join(ROOT, part), path.join(damaged, part), { recursive: true });
    writeFileSync(path.join(damaged, "rules"), "a file where the folder should be");
    const document = (policy: object) => JSON.stringify({ version: ROUTER_SETTINGS_VERSION, values: { ...DEFAULT_ROUTER_SETTINGS, ...policy } });
    const off = { injectSystemPromptHint: false };
    const worlds: { name: string; policy: World["policy"]; file: string | null; memory: string; dir?: string; without: string[]; log?: RegExp }[] = [
      { name: "saved", policy: {}, file: document({}), memory, without: [] },
      { name: "no policy file: the defaults", policy: {}, file: null, memory, without: [] },
      { name: "hint off", policy: off, file: document(off), memory: JSON.stringify({ version: 1, entries: [] }), without: ["hint"] },
      { name: "unreadable", policy: "unreadable", file: "{", memory: "{ broken", without: ["memory"], log: /cannot be read[^]*standing memory skipped/ },
      { name: "damaged rules folder", policy: {}, file: document({}), memory, dir: damaged, without: ["rules"], log: /\[model-router\] model rules skipped: / },
    ];
    try {
      for (const world of worlds) {
        // The plugin of the world before still watches the config, and would log that the one written below is broken.
        for (const stop of stops.splice(0)) stop();
        installedFrom(world.dir ?? INSTALLED, elsewhere);
        writeFileSync(memoryThere, world.memory);
        rmSync(path.join(saved, "policy.json"), { force: true });
        if (world.file !== null) writeFileSync(path.join(saved, "policy.json"), world.file);
        // `--home` alone says where to read.
        for (const file of [memoryFile, path.join(home, "config.json")]) writeFileSync(file, "{ broken");
        const logged = mock.method(console, "error", () => {}).mock;
        const cli = await cliAnswer(["--injection", "--home", elsewhere, "--cwd", shop]);
        const stderr = logged.calls.map((call) => call.arguments.join(" ")).join("\n");
        mock.restoreAll();
        assert.equal(cli.exitCode, 0, stderr);
        if (world.log) assert.match(stderr, world.log, world.name);
        else assert.equal(stderr, "", world.name);
        const state: World = { staff, policy: world.policy };
        installedFrom(world.dir ?? INSTALLED);
        writeFileSync(memoryFile, world.memory);
        const plugin = start(state);
        const { kinds } = JSON.parse(cli.stdout);
        assert.deepEqual(kinds.map(({ audience, category }: any) => `${audience.id} ${category.id}`), Object.keys(PIECES));
        for (const { audience, category, session, parts, tools } of kinds) {
          const kind = `${audience.id} ${category.id}`;
          const name = `${world.name}: ${kind}`;
          if (audience.id === "reader" || audience.id === "reviewer") assert.deepEqual(tools, category.id === "orche" ? ["work_page"] : [], name);
          if (audience.id === "queue") assert.deepEqual(tools, category.id === "orche" ? ["pick_model", "work_page"] : [], name);
          for (const { id, text } of parts) {
            for (const tool of ["pick_model", "work_page", "remember_instruction", "forget_instruction"]) {
              if (text.includes(tool)) assert.ok(tools.includes(tool), `${name}: "${id}" names ${tool}, which the session is not given`);
            }
          }
          const pieces = parts.map(({ id, when }: any) => (when ? "rules" : /^prompts\/(.+)\.md$/.exec(id)?.[1] ?? id));
          assert.deepEqual([...new Set(pieces)], PIECES[kind].split(" ").filter((piece) => !world.without.includes(piece)), name);
          assert.equal(new Set(parts.map((part: any) => part.id)).size, parts.length, name);
          for (const model of [null, "claude-opus-5-6"]) {
            state.agent = { provider: "claude", model };
            const request = await plugin.open({ ...session, cwd: shop });
            const given = parts.filter(({ when }: any) => !when || when.model === model).map(({ text }: any) => text);
            assert.deepEqual(request.appendSystemPrompt ?? [], given, `${name}, ${model}`);
            assert.deepEqual(request.tools.map((tool: any) => tool.name), tools, name);
          }
        }
        mock.restoreAll();
      }
    } finally {
      installedFrom(INSTALLED);
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });
  it("an orchestrator opens sealed, with or without a page, and Codex then gets tools to read files", async () => {
    const plugin = start({});
    const FILES = ["read_file", "search_files", "list_files"];
    const opened = async (category: string, request: object = {}) => {
      const { env, wrap, tools } = await plugin.open({ env: { OWN: "1" }, metadata: { "model-router.category": category }, ...request });
      return { env, wrap, files: tools.map((tool: any) => tool.name).filter((name: string) => FILES.includes(name)) };
    };
    const sealed = { OWN: "1", MODEL_ROUTER_SEAL: "1" };
    assert.deepEqual(await opened("orche"), { env: sealed, wrap: undefined, files: [] });
    assert.deepEqual(await opened("orche", { provider: "codex" }), { env: sealed, wrap: undefined, files: FILES });
    const queue = { "sq.run": "1", "model-router.category": "orche" };
    assert.deepEqual(await opened("orche", { provider: "codex", labels: queue, metadata: {} }), { env: sealed, wrap: undefined, files: FILES });
    assert.ok((await opened("orche", { provider: "opencode" })).wrap);
    // The same chat, given another category: Paseo opens it again with its own environment.
    for (const provider of ["codex", "opencode"]) assert.deepEqual(await opened("dev", { provider }), { env: { OWN: "1" }, wrap: undefined, files: [] });
    // Nobody would refuse it anything, so it does not open; the others do.
    installedFrom(path.join(home, "nowhere"));
    try {
      for (const provider of ["claude", "opencode"]) await assert.rejects(opened("orche", { provider }), /not opened, as nothing would seal it/);
      await opened("dev");
    } finally {
      installedFrom(INSTALLED);
    }
    // Counted as `orche` by default, and neither is one.
    for (const other of [{ workspaceId: null, labels: {}, metadata: {} }, { purpose: "history" }]) assert.deepEqual(await opened("orche", { provider: "codex", ...other }), { env: { OWN: "1" }, wrap: undefined, files: [] });
  });
  it("the hint can be switched off, and the tools stay", async () => {
    const request = await start({ policy: { injectSystemPromptHint: false } }).open();
    assert.deepEqual(request.tools.map((tool: any) => tool.name), ["pick_model", "remember_instruction", "forget_instruction", "work_page"]);
    assert.equal(told(request)[0], "Session category");
  });
});

describe("pick_model", () => {
  it("answers with the pick as text and as data", async () => {
    const result = await start({}).pick({});
    assert.equal(result.isError, false);
    assert.match(result.text, /^1\. Opus \(claude\/claude-opus-5-6, mode=auto, thinking=high\)/);
    assert.equal(result.structuredContent.picks[0].profileId, "opus");
  });
  it("the models passed over are not in the answer, however low their quota", async () => {
    const result = await start({ left: { claude: 1 } }).pick({});
    assert.deepEqual(Object.keys(result.structuredContent), ["category", "role", "picks", "warnings", "labels"]);
    assert.doesNotMatch(JSON.stringify(result), /opus/i);
  });
  it("an answer holds the labels the new agent is to carry, as text too", async () => {
    const plugin = start({});
    const labels = async (input: object) => {
      const { text, structuredContent } = await plugin.pick(input);
      assert.ok(text.endsWith(JSON.stringify(structuredContent.picks[0].create_agent)), text);
      assert.deepEqual(structuredContent.picks[0].create_agent.labels, structuredContent.labels);
      for (const key of Object.keys(structuredContent.labels)) assert.match(key, /^[A-Za-z_][A-Za-z0-9_]*$/);
      return structuredContent.labels;
    };
    assert.deepEqual(await labels({ role: "advisor" }), { mr: "dev:delegated" });
    assert.deepEqual(await labels({ role: "advisor", readOnly: true }), { mr: "dev:reviewer" });
    // A reader is read-only by its role.
    assert.deepEqual(await labels({ role: "reader" }), { mr: "dev:reader" });
    assert.deepEqual(await labels({ category: "orche", readOnly: true }), { mr: "orche:root" });
    assert.deepEqual(await labels({ category: "orche" }), { mr: "orche:root" });
  });
  it("every pick has the input create_agent is to be called with, in the text as in the data", async () => {
    const inputs = async (input: object) => {
      const plugin = start({});
      const agentProfiles = PROFILES.map((profile) => (profile.id === "neon" ? { ...profile, options: { fast: true, auto_accept: true } } : profile));
      plugin.paseo.config.get = async () => ({ config: { agentProfiles, providers: {} } }) as any;
      const { text, structuredContent } = await plugin.pick({ count: 3, ...input });
      const told = text.split("\n").flatMap((line: string) => /^create_agent input for pick \d+ \(add title and initialPrompt\): (.*)$/.exec(line)?.[1] ?? []);
      assert.deepEqual(told, structuredContent.picks.map((pick: any) => JSON.stringify(pick.create_agent)));
      return Object.fromEntries(structuredContent.picks.map((pick: any) => [pick.profileId, pick.create_agent]));
    };
    const labels = { mr: "dev:delegated" };
    assert.deepEqual(await inputs({}), {
      opus: { provider: "claude/claude-opus-5-6", settings: { modeId: "auto", thinkingOptionId: "high" }, labels },
      neon: { provider: "antigravity/gemini-4-neon", settings: { modeId: "full-access", features: { fast: true, auto_accept: true } }, labels },
      astra: { provider: "codex/gpt-6.3-astra", settings: { modeId: "full-access" }, labels },
    });
    // One that only reads is not to approve by itself what it asks.
    for (const input of [{ readOnly: true }, { role: "reader" }]) assert.deepEqual((await inputs(input)).neon.settings, { modeId: "plan", features: { fast: true } });
  });
  it("what a profile leaves open is not in the input, and one without a model has none and is named", async () => {
    const pick = async (profile: object) => {
      const plugin = start({});
      plugin.paseo.config.get = async () => ({ config: { agentProfiles: [{ id: "opus", name: "Opus", provider: "claude", ...profile }], providers: {} } }) as any;
      return plugin.pick({});
    };
    const bare = await pick({ model: "claude-opus-5-6", options: {} });
    assert.deepEqual(bare.structuredContent.picks[0].create_agent, { provider: "claude/claude-opus-5-6", labels: { mr: "dev:delegated" } });
    for (const model of [undefined, ""]) {
      const { text, structuredContent, isError } = await pick({ model, modeId: "auto" });
      assert.equal(isError, false);
      assert.equal(Object.hasOwn(structuredContent.picks[0], "create_agent"), false);
      assert.match(structuredContent.warnings.join(), /Profile Opus names no model/);
      assert.match(text, /Profile Opus names no model/);
      assert.doesNotMatch(text, /create_agent input/);
    }
  });
  it("a category nobody has a role in is answered with nobody, and says where to set it", async () => {
    const result = await start({}).pick({ category: "art" });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.labels, undefined);
    assert.match(result.text, /No agent profile is switched on for 'art'.*Settings/);
  });
  it("keeps to a named employee, and says who there is when the name is unknown", async () => {
    const plugin = start({ staff: { "gemini-neon-4": { nickname: "네온" } } });
    assert.equal((await plugin.pick({ staff: "네온" })).structuredContent.picks[0].profileId, "neon");
    const unknown = await plugin.pick({ staff: "아무개" });
    assert.equal(unknown.isError, true);
    assert.match(unknown.text, /네온 \(Gemini Neon 4\)/);
  });
  // The only advisor for art is of the author's family; the caller is Claude.
  const art = { entries: ruleLists({ art: [{ profileId: "astra", enabled: true, roles: ["advisor"] }, { profileId: "opus", enabled: true, roles: ["primary"] }] }) };
  it("a review goes to another family than the model that made the work, named with or without its provider", async () => {
    const plugin = start({ policy: art });
    for (const reviewOf of ["codex/gpt-6.3-astra", "gpt-6.3-astra"]) {
      const result = await plugin.pick({ category: "art", role: "advisor", reviewOf });
      assert.match(result.text, /^1\. Opus .*outside art\/advisor$/m);
      assert.deepEqual(Object.keys(result.structuredContent), ["category", "role", "picks", "warnings", "labels"]);
      assert.deepEqual(result.structuredContent.picks.map((p: any) => [p.profileId, p.outsideRole]), [["opus", true]]);
      assert.deepEqual(result.structuredContent.warnings, []);
    }
  });
  it("a review by a named employee of the author's family is answered with the warning", async () => {
    const result = await start({ policy: art }).pick({ category: "art", role: "advisor", reviewOf: "codex/gpt-6.3-astra", staff: "Astra" });
    assert.equal(result.structuredContent.picks[0].profileId, "astra");
    assert.match(result.text, /Not an independent review: Astra .*restricted to a named employee/);
  });
  it("reviewOf with another role, empty, or of no readable family picks nobody and says why", async () => {
    const plugin = start({});
    for (const input of [{ role: "primary", reviewOf: "codex/gpt-6.3-astra" }, { role: "advisor", reviewOf: " " }, { role: "advisor", reviewOf: "Astra" }, { role: "advisor", reviewOf: "codex/" }, { role: "advisor", reviewOf: "/gpt-6.3-astra" }]) {
      const result = await plugin.pick(input);
      assert.equal(result.isError, true, JSON.stringify(input));
      assert.match(result.text, /`reviewOf` goes only with role 'advisor'.*provider\/model/);
      assert.equal(result.structuredContent, undefined);
    }
  });
  it("tells the agent to ask the user when the named employee is at the floor", async () => {
    const result = await start({ left: { gemini: 1 } }).pick({ staff: "Neon" });
    assert.equal(result.isError, true);
    assert.match(result.text, /not available: .*quota.*Ask the user/);
  });
  it("picks nobody while the policy cannot be read, and says so whatever the daemon answers", async () => {
    const result = await start({ policy: "unreadable", daemon: "down" }).pick({});
    assert.equal(result.isError, true);
    assert.match(result.text, /could not read its policy/);
    assert.equal(result.structuredContent, undefined);
  });
});

describe("the workspace page", () => {
  const startChat = () => start({ agent: { provider: "claude" } });
  const folder = path.join(home, "plugin-data", "model-router", "work-pages");
  const file = (workspaceId: string) => path.join(folder, `${workspaceId}.md`);
  const page = (workspaceId: string, text: string) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(file(workspaceId), text);
  };
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  const forUnit = { "model-router.origin": "delegated", "model-router.category": "dev" };
  const last = (request: any): string => (request.appendSystemPrompt ?? []).at(-1) ?? "";
  const revisionIn = ({ text }: { text: string }) => /revision (\w{12})/i.exec(text)?.[1];
  const toolOf = async (plugin: ReturnType<typeof start>, id: string, workspaceId = "stairs", labels: object = {}) => {
    const tool = (await plugin.open({ agentId: id, workspaceId, labels })).tools.find(({ name }: any) => name === "work_page");
    return (input: object): Promise<{ text: string; isError?: boolean }> => tool.execute(tool.input.parse(input), { paseo: plugin.paseo, agent: { id, workspaceId } });
  };

  it("neither tool needs a name and picks need no page", async () => {
    const plugin = startChat();
    const tools = (await plugin.open()).tools;
    for (const name of ["pick_model", "work_page"]) {
      const tool = tools.find((t: any) => t.name === name);
      const schema = z.toJSONSchema(tool.input, { io: "input" });
      assert.equal(Object.hasOwn(schema.properties ?? {}, "work"), name === "work_page");
      assert.ok(z.fromJSONSchema(schema).safeParse(name === "pick_model" ? { role: "primary" } : { action: "read" }).success);
    }
    assert.equal((await plugin.pick({ category: "orche" })).isError, false);
  });

  it("the CLI never reads a workspace page for its synthetic session", async () => {
    page("any", "private overview");
    const cli = await cliAnswer(["--injection", "--home", home, "--cwd", home]);
    assert.equal(cli.exitCode, 0);
    assert.doesNotMatch(cli.stdout, /private overview/);
    assert.match(last(await startChat().open({ workspaceId: "any" })), /private overview$/);
  });

  it("a delegated orche can create, read, replace and end the page without changing the record", async () => {
    const labels = { ...forUnit, "model-router.category": "orche", "model-router.readOnly": "true" };
    const world = { agent: { provider: "claude", labels } };
    const plugin = start(world);
    const call = await toolOf(plugin, "a", "stairs", labels);
    const first = await call({ action: "write", text: "one" });
    assert.ok(revisionIn(first));
    const second = await call({ action: "write", text: "two", revision: revisionIn(first) });
    assert.equal(revisionIn(await call({ action: "read" })), revisionIn(second));
    assert.match(last(await plugin.open({ labels, reason: "resume" })), /two$/);
    assert.equal((await call({ action: "end", revision: revisionIn(second) })).isError, undefined);
    assert.deepEqual(world.agent, { provider: "claude", labels });
  });

  it("a cached tool refuses every action when live eligibility is lost", async () => {
    page("stairs", "keep");
    const world: World = { agent: { provider: "claude" } };
    const tool = await toolOf(start(world), "a");
    const revision = revisionIn(await tool({ action: "read" }));
    for (const agent of ["unreadable", { archivedAt: "today" }, { workspaceId: undefined }, { workspaceId: "other" },
      { metadata: { "model-router.category": "art" } }, { labels: forUnit }] as const) {
      world.agent = agent;
      for (const input of [{ action: "read" }, { action: "write", text: "replace", revision }, { action: "end", revision }]) {
        assert.equal((await tool(input)).isError, true);
      }
    }
    assert.equal(readFileSync(file("stairs"), "utf8"), "keep");
    assert.equal(existsSync(file("other")), false);
  });
  it("at a turn end an orchestrator is held first and moved to another model after that", async () => {
    page("stairs", "계단");
    const chat = { status: "idle", provider: "claude", currentModeId: "bypassPermissions" };
    const plugin = start({ left: { claude: 1 }, agent: chat });
    await plugin.turnEnds();
    // There is no daemon here to do either, so each says that it failed.
    const failed = plugin.errors().map((line) => /mode of an orchestrator not set|mid-session move failed/.exec(line)?.[0]).filter(Boolean);
    assert.deepEqual(failed, ["mode of an orchestrator not set", "mid-session move failed"]);
  });
  it("a new orchestrator is created in the mode it is held in, where Paseo creates one in it; nobody else is", async () => {
    page("stairs", "계단");
    const plugin = startChat();
    const modes = async (input: object) => {
      const { structuredContent, text } = await plugin.pick({ category: "orche", count: 3, ...input });
      for (const { modeId } of structuredContent.picks) assert.ok(text.includes(`mode=${modeId}`));
      return Object.fromEntries(structuredContent.picks.map((p: any) => [p.provider, p.modeId]));
    };
    const own = { claude: "auto", antigravity: "full-access", codex: "full-access" };
    const held = { ...own, claude: "default", antigravity: "default" };
    assert.deepEqual(await modes({}), held);
    assert.deepEqual(await modes({ role: "light" }), held);
    assert.deepEqual(await modes({ role: "advisor", readOnly: true }), { ...own, claude: "plan", antigravity: "plan" });
    assert.deepEqual(await modes({ category: "dev" }), own);
    plugin.whileUsageIsRead(() => rmSync(file("stairs")));
    assert.deepEqual(await modes({}), own);
    plugin.whileUsageIsRead(() => page("stairs", "back"));
    assert.deepEqual(await modes({}), held);
  });
  it("all orche audiences alone receive the current workspace page and tool", async () => {
    const plugin = startChat();
    const reviewer = { ...forUnit, "model-router.readOnly": "true" };
    for (const text of ["first overview", "new overview"]) {
      page("stairs", text);
      for (const labels of [{}, forUnit, reviewer, { ...reviewer, "model-router.reader": "true" }, { "sq.run": "1" }]) {
        for (const category of ["orche", "dev", "art", "writing"]) {
          const request = await plugin.open({ labels: { ...labels, "model-router.category": category }, reason: "resume" });
          assert.equal(request.tools.some((tool: any) => tool.name === "work_page"), category === "orche");
          assert.equal(last(request).endsWith(text), category === "orche");
        }
      }
      assert.ok(last(await plugin.open({ background: true, labels: { "model-router.category": "orche" } })).endsWith(text));
      assert.ok(!last(await plugin.open({ workspaceId: "other" })).includes(text));
      assert.ok(!last(await plugin.open({ purpose: "history" })).includes(text));
    }
  });
  it("missing pages are silent and unusable pages are logged without blocking open", async () => {
    const plugin = startChat();
    const plain = await plugin.open();
    const logged = () => plugin.errors().filter((line) => line.includes("work page skipped")).length;
    assert.equal(logged(), 0);
    page("empty", "");
    page("long", "가".repeat(2_001));
    mkdirSync(file("folder"));
    for (const workspaceId of ["empty", "long", "folder", "../../secret", "con"]) {
      const request = await plugin.open({ workspaceId });
      assert.deepEqual([request.appendSystemPrompt, request.tools], [plain.appendSystemPrompt, plain.tools]);
    }
    assert.equal(logged(), 5);
  });
  it("writes a whole page within the UTF-8 byte limit", async () => {
    const plugin = startChat();
    assert.equal((await plugin.open({ labels: forUnit })).tools.some(({ name }: any) => name === "work_page"), false);
    const tool = await toolOf(plugin, "a");
    const tooLong = await tool({ action: "write", text: "가".repeat(2_001) });
    assert.equal(tooLong.isError, true);
    assert.match(tooLong.text, /6003 bytes/);
    for (const input of [{ action: "write", text: " " }, { action: "write" }, { action: "read", text: "x" }, { action: "read" }, { action: "end" }]) {
      assert.equal((await tool(input)).isError, true, JSON.stringify(input));
    }
    assert.equal(existsSync(folder), false);
    assert.equal((await tool({ action: "write", text: "가".repeat(2_000) })).isError, undefined);
    await tool({ action: "write", text: "둘째", revision: revisionIn(await tool({ action: "read" })) });
    assert.equal(readFileSync(file("stairs"), "utf8"), "둘째");
    assert.deepEqual(readdirSync(path.dirname(file("stairs"))), ["stairs.md"]);
    assert.match((await tool({ action: "read" })).text, /^Revision \w{12}:\n\n둘째$/);
    assert.equal((await tool({ action: "end", revision: revisionIn(await tool({ action: "read" })) })).isError, undefined);
    assert.equal(existsSync(file("stairs")), false);
  });
  it("a page is changed only by whoever was given it as it now stands, whatever session that is", async () => {
    let plugin = startChat();
    let a = await toolOf(plugin, "a");
    const first = revisionIn(await a({ action: "write", text: "하나" }));
    const refused = async (input: object, says: RegExp) => {
      const before = readFileSync(file("stairs"));
      const result = await a(input);
      assert.equal(result.isError, true);
      assert.match(result.text, says);
      assert.deepEqual(readFileSync(file("stairs")), before);
    };
    await refused({ action: "write", text: "다른 작업" }, /there is a work page already/);
    await refused({ action: "end" }, /not the revision/);
    const second = revisionIn(await a({ action: "write", text: "둘", revision: first }));
    // The plugin is loaded anew and the session reopened, which tells the session nothing: what it holds is still old.
    for (const stop of stops.splice(0)) stop();
    mock.restoreAll();
    plugin = startChat();
    a = await toolOf(plugin, "a");
    await refused({ action: "write", text: "셋", revision: first }, /not the revision.*Read it again/);
    await refused({ action: "end", revision: first }, /not the revision.*Read it again/);
    // Two at once with the same revision, and two at once to create a page: the second is refused.
    const twice = async (input: object) => (await Promise.all([a(input), a(input)])).map(({ isError }) => Boolean(isError));
    assert.deepEqual(await twice({ action: "write", text: "셋", revision: second }), [false, true]);
    // Given at the open, the revision needs no read.
    const given = revisionIn({ text: last(await plugin.open()) });
    assert.equal((await a({ action: "end", revision: given })).isError, undefined);
    // An old revision does not bring an ended work back.
    assert.match((await a({ action: "write", text: "넷", revision: given })).text, /there is no work page/);
    assert.equal(existsSync(file("stairs")), false);
    assert.deepEqual(await twice({ action: "write", text: "x" }), [false, true]);
  });
  describe("of a named work", () => {
    const WORK = "work/stairs-plan";
    const labels = { "model-router.category": "orche", "model-router.work": WORK };
    /** A repository, a worktree of it elsewhere and another repository. */
    const [main, worktree, other] = ["named-main", "named-worktree", "named-other"].map((name) => path.join(home, name));
    for (const dir of [path.join(main, ".git", "worktrees", "w"), worktree, path.join(other, ".git")]) mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(worktree, ".git"), `gitdir: ${path.join(main, ".git", "worktrees", "w")}`);
    writeFileSync(path.join(main, ".git", "worktrees", "w", "commondir"), "../..");
    /** The tool of a chat in this folder and workspace, with these labels. */
    const toolIn = async (cwd: string, workspaceId: string, own: Record<string, string>) => {
      const plugin = start({ agent: { provider: "claude", workspaceId, labels: own } });
      const tool = (await plugin.open({ workspaceId, labels: own, cwd })).tools.find(({ name }: any) => name === "work_page");
      return (input: object): Promise<{ text: string; isError?: boolean }> => tool.execute(tool.input.parse(input), { paseo: plugin.paseo, agent: { id: "a", workspaceId, cwd } });
    };

    it("it is one page in every checkout of the repository, by label or by name, and none in another", async () => {
      const queue = await toolIn(worktree, "ramp", { ...labels, "sq.run": "1" });
      const first = revisionIn(await queue({ action: "write", text: "one" }));
      const chat = await toolIn(main, "stairs", {});
      assert.match((await chat({ action: "read", work: WORK })).text, /one$/);
      assert.match((await chat({ action: "read" })).text, /there is no work page/);
      assert.match((await (await toolIn(other, "stairs", labels))({ action: "read" })).text, /there is no work page/);
      assert.ok(revisionIn(await chat({ action: "write", work: WORK, text: "two", revision: first })));
      assert.match((await queue({ action: "write", text: "three", revision: first })).text, /not the revision/);
      assert.deepEqual(readdirSync(folder), [`${await projectId(main)}~work~stairs-plan.md`]);

      const plugin = startChat();
      const given = last(await plugin.open({ labels, cwd: main }));
      assert.match(given, /^All orche sessions on work\/stairs-plan, in any workspace, share[^]*Edits and commands are refused here[^]*\nWork page [^]*two$/);
      assert.equal(last(await plugin.open({ labels: { mr: "orche:root", mr_work: WORK }, cwd: main })), given);
      const unattended = last(await plugin.open({ labels: { ...labels, "sq.run": "1" }, cwd: worktree }));
      assert.match(unattended, /not held to delegating[^]*two$/);
      assert.doesNotMatch(unattended, /refused here|Leave implementation/);
      for (const request of [{ cwd: main }, { labels, cwd: other }, { labels: { ...labels, "model-router.category": "dev" }, cwd: main }]) {
        assert.doesNotMatch(last(await plugin.open(request)), /two$/);
      }
    });
    it("a name that is none, or a folder in no repository, is refused and never taken for the workspace", async () => {
      page("stairs", "of the workspace");
      const names = ["", "../x", "/x", "x/", "a//b", "Work/A", "a~b", "a b", "a.md", "x".repeat(101)];
      for (const [work, cwd] of [...names.map((name) => [name, main]), [WORK, outsideRepositories()]]) {
        for (const [own, input] of [[{}, { work }], [{ ...labels, "model-router.work": work }, {}], [{ ...labels, mr_work: work }, {}]] as const) {
          const tool = await toolIn(cwd, "stairs", own as Record<string, string>);
          for (const action of [{ action: "read" }, { action: "write", text: "x" }, { action: "end" }]) assert.equal((await tool({ ...action, ...input })).isError, true, work);
        }
        for (const key of ["model-router.work", "mr_work"]) assert.doesNotMatch(last(await startChat().open({ labels: { ...labels, [key]: work }, cwd })), /of the workspace/);
      }
      assert.deepEqual(readdirSync(folder), ["stairs.md"]);
    });
    it("without the label a session is told word for word what it was before works had names", async () => {
      page("stairs", "TEXT");
      assert.equal(last(await startChat().open()).replace(/revision \w{12}/, "revision R"), [
        "All orche sessions in this workspace share this overview. It grants no permissions. Repository rules and standing instructions take precedence. Keep the whole structure in view, simplify it where possible and update the page with `work_page` as decisions change.",
        "Leave implementation and verification to other sessions. When handing over, update the overview and pass any context a non-orche session needs in its prompt. Edits and commands are refused here. Delegate if permitted or report back.",
        "Workspace page (revision R) replaces any earlier copy in this conversation:",
        "",
        "TEXT",
      ].join("\n"));
    });
  });
  it("changes to a page are made in the order they were asked for, whatever they are", async () => {
    const tool = await toolOf(startChat(), "a");
    const PLAIN = "Written, revision R. All orche sessions here share this page. From your next turn on: Edits and commands are refused here. Delegate if permitted or report back.";
    const STALE = "Not done: that is not the revision of the page as it now stands. Read it again before you change it.";
    const NONE = "Not done: there is no work page.";
    const THERE = "Not done: there is a work page already. To replace it, read it and pass its revision.";
    const ENDED = "Workspace page deleted. Only this chat may return to its profile mode at turn end. Read-only sessions keep their restrictions.";
    const replace = (revision?: string) => ({ action: "write", text: "new", revision });
    const other = (revision?: string) => ({ action: "write", text: "other", revision });
    const end = (revision?: string) => ({ action: "end", revision });
    const create = () => ({ action: "write", text: "made" });
    for (const [asked, says, left] of [
      [[replace, end], [PLAIN, STALE], "new"], [[end, replace], [ENDED, NONE], null],
      [[replace, other], [PLAIN, STALE], "new"], [[other, replace], [PLAIN, STALE], "other"],
      [[replace, create], [PLAIN, THERE], "new"], [[create, replace], [THERE, PLAIN], "new"],
      [[end, create], [ENDED, PLAIN], "made"], [[create, end], [THERE, ENDED], null],
    ] as const) {
      rmSync(folder, { recursive: true, force: true });
      const revision = revisionIn(await tool({ action: "write", text: "hello" }));
      const answers = await Promise.all(asked.map((input) => tool(input(revision))));
      const name = asked.map((input) => input.name).join(", then ");
      assert.deepEqual(answers.map(({ text }) => text.replace(/revision \w{12}/, "revision R")), says, name);
      assert.equal(existsSync(file("stairs")) ? readFileSync(file("stairs"), "utf8") : null, left, name);
    }
  });
  describe("with a premise block", () => {
    /** What four mistakes of one work were made with (2026-12-28). */
    const checkout = path.join(home, "premise-checkout");
    const values = path.join(home, "premise-values");
    const camera = "Assets/Dist/Scripts/Camera/GroundView/CameraGroundView.cs:87";
    const FRAME = [
      `values ${values}`,
      "scope Assets/Dist/Scripts/Map/** Assets/Dist/Scripts/WorldGen/**",
      "goal install_frame | mean@3x2.5km | 58.8 -> 0.588 ms",
    ];
    const RAY = "assume C.ray_max | max | 225 m ±10%";
    const CAUSE = `cause C.ray_max | ${camera}`;
    const block = (...rows: string[]) => ["# Hitch", "", "```premise", ...rows, "```", "", "Notes."].join("\n");
    const measured = (unit: string, ...rows: object[]) => writeFileSync(path.join(values, `${unit}.values.json`), JSON.stringify({ v: 1, unit, values: rows }));
    const ray = (value: number, more: object = {}) => ({ name: "C.ray_max", side: "new", stat: "max", value, unit: "m", from: "c0b/foot1.log", valid: true, ...more });
    const today = { name: "C.prep_max", side: "now", stat: "max", value: 46.0, unit: "ms" };
    const typed: World = { messages: [["msg_1798000000000_a1b2c3", "바꿔"]] };
    const byAgent: World = { messages: [["agent-message-1", "change it"]] };
    beforeEach(() => {
      for (const dir of [values, path.join(checkout, ".git")]) mkdirSync(dir, { recursive: true });
    });
    afterEach(() => [values, checkout].forEach((dir) => rmSync(dir, { recursive: true, force: true })));

    interface Tools { labels?: Record<string, string>; world?: World; workspaceId?: string }
    const chatOf = async ({ labels = {}, world = {}, workspaceId = "stairs" }: Tools = {}) => {
      const plugin = start({ agent: { provider: "claude", workspaceId, labels }, ...world });
      const { tools } = await plugin.open({ workspaceId, labels, cwd: checkout });
      const context = { paseo: plugin.paseo, agent: { id: "a", provider: "claude", workspaceId, cwd: checkout } };
      const use = (name: string) => (input: object) => {
        const tool = tools.find((t: any) => t.name === name);
        return tool.execute(tool.input.parse(input), context) as Promise<{ text: string; isError?: boolean; structuredContent?: any }>;
      };
      return { plugin, page: use("work_page"), pick: use("pick_model") };
    };
    /** Writes the page over the one there, as the chat of this world. */
    const write = async (text: string, tools?: Tools) => {
      const chat = await chatOf(tools);
      const there = existsSync(file("stairs")) ? revisionIn(await chat.page({ action: "read" })) : undefined;
      return chat.page({ action: "write", text, revision: there });
    };
    const refused = (result: { text: string; isError?: boolean }, ...says: RegExp[]) => {
      assert.equal(result.isError, true, result.text);
      for (const each of says) assert.match(result.text, each);
    };
    const passes = (result: { text: string; isError?: boolean }) => assert.equal(result.isError ?? false, false, result.text);

    it("a technique in the place of the goal is refused, and only the user moves a goal", async () => {
      refused(await write(block(...FRAME.slice(0, 2), "goal C 콜라이더")), /statistic/, /number/);
      assert.equal(existsSync(file("stairs")), false);
      passes(await write(block(...FRAME)));
      const moved = block(...FRAME).replace("0.588", "27.5");
      refused(await write(moved, { world: byAgent }), /goal install_frame/, /user/);
      passes(await write(block(...FRAME).replace("58.8 ->", "58.80 ->"), { world: byAgent }));
      passes(await write(moved, { world: typed }));
    });
    it("a kill line without today's value is refused, every missing field named at once", async () => {
      refused(await write(block(...FRAME, "kill C.prep_max | max | stop > 10 ms", "kill C.flush")), /C\.prep_max.*today's value.*source/, /C\.flush.*statistic.*today's value.*number to stop at.*source/);
      const line = "kill C.prep_max | max | now 46.0 ms | stop > 46.0 ms | c0c.values.json";
      refused(await write(block(...FRAME, line.replace(" now 46.0 ms ", "  "))), /kill C\.prep_max: no today's value\. Form/);
      refused(await write(block(...FRAME, line)), /now 46 ms, but c0c\.values\.json is not in the/);
      measured("c0c", today);
      refused(await write(block(...FRAME, line.replace("now 46.0", "now 10"))), /now 10 ms, but c0c\.values\.json has 46 ms/);
      passes(await write(block(...FRAME, line)));
    });
    it("667 m measured against 225 m assumed is told at a write, and nobody is picked to build until a cause is named", async () => {
      measured("c0b", ray(667));
      const noted = await write(block(...FRAME, RAY));
      passes(noted);
      assert.match(noted.text, /225 m ±10%.*667 m.*c0b\.values\.json.*no dev pick that builds/);
      refused(await (await chatOf()).pick({}), /assumed 225 m.*measured 667 m/, /cause C\.ray_max \| <path>:<line>/);
      passes(await write(block(...FRAME, RAY, "cause C.ray_max | Assets/Dist/Scripts/Map/Ray.cs:12")));
      passes(await (await chatOf()).pick({}));
    });
    it("a cause outside the scope holds the picks for building until that cause was reviewed, by another agent", async () => {
      measured("c0b", ray(667));
      const page = (...rows: string[]) => block(...FRAME, RAY, CAUSE, ...rows);
      const noted = await write(page());
      passes(noted);
      assert.match(noted.text, /CameraGroundView\.cs:87, is outside the scope/);
      refused(await write(page(`review ${camera} | a`)), /yourself/);
      passes(await write(page("review Assets/Other.cs:1 | reviewer")));
      refused(await (await chatOf()).pick({}), /CameraGroundView\.cs:87, is outside the scope/, /Who owns this value/, /`review Assets.*CameraGroundView\.cs:87 \| <its agent ID>`/);
      passes(await write(page(`review ${camera} | reviewer`)));
      passes(await (await chatOf()).pick({}));
    });
    it("picks for building wait for the cause, of a workspace's page and of a named work's alike; others do not", async () => {
      const labels = { "model-router.category": "orche", "model-router.work": "world-streaming-hitch" };
      for (const own of [{ labels: {} }, { labels, workspaceId: "ramp" }]) {
        rmSync(folder, { recursive: true, force: true });
        rmSync(path.join(values, "c0b.values.json"), { force: true });
        const chat = await chatOf(own);
        const free = await chat.pick({});
        const first = await chat.page({ action: "write", text: block(...FRAME, RAY) });
        // What is not measured yet is asked for, with the place and the form.
        assert.match((await chat.pick({})).structuredContent.warnings.join(), /<unit>\.values\.json.*C\.ray_max/);
        measured("c0b", ray(230));
        assert.deepEqual(await chat.pick({}), free);
        measured("c0b", ray(230), ray(667));
        for (const input of [{}, { role: "light" }, { role: "advisor" }]) {
          const held = await chat.pick(input);
          refused(held, /C\.ray_max.*667 m/, /cause C\.ray_max/);
          assert.equal(held.structuredContent, undefined);
        }
        for (const input of [{ readOnly: true }, { role: "reader" }, { category: "orche" }]) passes(await chat.pick(input));
        // A chat with another page, or with none, is not held by this one.
        passes(await (await chatOf({ workspaceId: "elsewhere" })).pick({}));
        const second = await chat.page({ action: "write", text: block(...FRAME, RAY, "cause C.ray_max | open:c0d"), revision: revisionIn(first) });
        assert.deepEqual(await chat.pick({}), free);
        await chat.page({ action: "write", text: block(...FRAME, RAY, CAUSE), revision: revisionIn(second) });
        refused(await chat.pick({}), /outside the scope/);
        assert.match((await chat.pick({ readOnly: true })).text, /Who owns this value/);
      }
    });
    it("a turn that a notice started is not the user's, nor is one of which that is not told in time; what is nobody's to guard is written all the same", { timeout: 20_000 }, async () => {
      passes(await write(block(...FRAME)));
      const moved = block(...FRAME).replace("0.588", "27.5");
      const said = { turnId: "t1", item: { type: "user_message", text: "바꿔", clientMessageId: "msg_1798000000000_a1b2c3" } };
      const notice = { turnId: "t2", item: { type: "tool_call", name: "agent_finished" } };
      refused(await write(moved, { world: { timeline: [said, notice] } }), /goal install_frame: changed or removed/);
      // The deadline does not keep a process alive by itself.
      const alive = setInterval(() => {}, 100);
      try {
        const before = readFileSync(file("stairs"), "utf8");
        for (const messages of ["never", "unreadable"] as const) {
          const chat = await chatOf({ world: { messages } });
          const revision = revisionIn(await chat.page({ action: "read" }));
          const why = messages === "never" ? /goal install_frame.*\(who started this turn was not told within 2 s: try again\)/ : /goal install_frame.*\(no timeline: try again\)/;
          for (const input of [{ action: "write", text: moved }, { action: "write", text: "no block" }, { action: "end" }]) refused(await chat.page({ ...input, revision }), why);
          assert.equal(readFileSync(file("stairs"), "utf8"), before);
        }
        // What is thrown need not be an error, nor the message of one a text.
        for (const thrown of [null, undefined, Object.assign(new Error(), { message: Object.create(null) })]) {
          const chat = await chatOf({ world: { beforeMessages: () => Promise.reject(thrown) } });
          const revision = revisionIn(await chat.page({ action: "read" }));
          for (const input of [{ action: "write", text: moved }, { action: "write", text: "no block" }, { action: "end" }]) refused(await chat.page({ ...input, revision }), /goal install_frame.*That takes a turn/);
          assert.equal(readFileSync(file("stairs"), "utf8"), before);
        }
        passes(await write(`${before}\nMore.`, { world: { messages: "never" } }));
      } finally {
        clearInterval(alive);
      }
      passes(await write(moved, { world: { timeline: [notice, { ...said, turnId: "t3" }] } }));
    });
    it("builds that no longer move the goal stop at a kill line on what the benchmark counts, until the user moves it (F, G2, H)", async () => {
      /** As a benchmark would publish it: how many builds in a row brought no gain. */
      const stalls = (side: string, value: number) => ({ name: "goal_stall", side, stat: "consecutive", value, unit: "runs", valid: true });
      const mean = (name: string, side: string, value: number) => ({ name, side, stat: "mean", value, unit: "ms", valid: true });
      const line = "kill goal_stall | consecutive | now 0 runs | stop > 0 runs | f1.values.json";
      const page = (...rows: string[]) => block(...FRAME, line, ...rows);
      const free = await (await chatOf({ workspaceId: "elsewhere" })).pick({});
      // F gained: both means were FASTER.
      measured("f1", mean("F.install", "now", 47.997), mean("F.install", "new", 40.894), mean("F.unload", "now", 47.485), mean("F.unload", "new", 42.359), stalls("now", 0), stalls("new", 0));
      passes(await write(page(), { world: byAgent }));
      const agent = await chatOf({ world: byAgent });
      assert.deepEqual(await agent.pick({}), free);
      // G2 did not: both were NO_DIFF. H is not handed out.
      measured("g2", mean("G2.install", "now", 41.504), mean("G2.install", "new", 41.764), mean("G2.unload", "now", 43.367), mean("G2.unload", "new", 41.539), stalls("new", 1));
      const STOPPED = /goal_stall: kill line > 0 runs consecutive was passed, 1 runs consecutive \(g2\.values\.json\)\. Only the user lifts it/;
      for (const input of [{}, { role: "light" }, { role: "advisor" }]) {
        const held = await agent.pick(input);
        refused(held, STOPPED);
        assert.equal(held.structuredContent, undefined);
      }
      // The cause can be looked for, and the work handed over, by whoever is told of the stop.
      for (const input of [{ readOnly: true }, { role: "reader" }, { category: "orche" }]) {
        const picked = await agent.pick(input);
        passes(picked);
        assert.match(picked.structuredContent.warnings.join(), STOPPED);
        assert.match(picked.structuredContent.warnings.join(), /Until then: no dev pick that builds/);
      }
      // Nothing an agent writes lifts it, nor does a later gain in another file.
      for (const rows of [["cause goal_stall | open:h1"], [`cause goal_stall | ${camera}`, `review ${camera} | reviewer`]]) {
        const written = await write(page(...rows), { world: byAgent });
        passes(written);
        assert.match(written.text, STOPPED);
        refused(await agent.pick({}), STOPPED);
      }
      passes(await write(page(), { world: byAgent }));
      measured("h1", stalls("new", 0));
      refused(await agent.pick({}), STOPPED);
      const [before, raised] = [readFileSync(file("stairs"), "utf8"), page().replace("> 0 runs", "> 1 runs")];
      for (const text of [raised, block(...FRAME), "no block"]) refused(await write(text, { world: byAgent }), /kill goal_stall: changed or removed/);
      const revision = revisionIn(await agent.page({ action: "read" }));
      const kept = await agent.page({ action: "end", revision });
      assert.deepEqual(kept, { isError: true, text: "Not done: nothing was deleted, the premise block has rows that are the user's: goal install_frame, kill goal_stall, values, scope. That takes a turn started by a message the user typed; an answer in a dialog is none." });
      assert.equal(readFileSync(file("stairs"), "utf8"), before);
      // The user raises the line, and may end the page.
      passes(await write(raised, { world: typed }));
      assert.deepEqual(await agent.pick({}), free);
      const user = await chatOf({ world: typed });
      passes(await user.page({ action: "end", revision: revisionIn(await user.page({ action: "read" })) }));
      assert.equal(existsSync(file("stairs")), false);
    });
    it("a page that names only causes and reviews is ended by an agent", async () => {
      const chat = await chatOf({ world: byAgent });
      const first = await chat.page({ action: "write", text: block("cause C.ray_max | open:c0d") });
      passes(await chat.page({ action: "end", revision: revisionIn(first) }));
      assert.equal(existsSync(file("stairs")), false);
    });
    it("a page that is changed while its end is checked is not deleted, and others are not kept waiting", async () => {
      let answer = () => {};
      let asked = () => {};
      const isAsked = new Promise<void>((done) => (asked = done));
      const chat = await chatOf({ world: { ...typed, beforeMessages: () => (asked(), new Promise<void>((done) => (answer = done))) } });
      const first = revisionIn(await chat.page({ action: "write", text: block(...FRAME) }));
      const slow = chat.page({ action: "end", revision: first });
      await isAsked;
      const meanwhile = block(...FRAME, RAY);
      passes(await chat.page({ action: "write", text: meanwhile, revision: first }));
      answer();
      refused(await slow, /not the revision/);
      assert.equal(readFileSync(file("stairs"), "utf8"), meanwhile);
    });
    it("a page that is changed while a check is under way is not written over", async () => {
      let answer = () => {};
      let asked = () => {};
      const isAsked = new Promise<void>((done) => (asked = done));
      const chat = await chatOf({ world: { ...typed, beforeMessages: () => (asked(), new Promise<void>((done) => (answer = done))) } });
      const first = revisionIn(await chat.page({ action: "write", text: block(...FRAME) }));
      const slow = chat.page({ action: "write", text: block(...FRAME).replace("0.588", "27.5"), revision: first });
      await isAsked;
      const meanwhile = block(...FRAME, RAY);
      passes(await chat.page({ action: "write", text: meanwhile, revision: first }));
      answer();
      refused(await slow, /not the revision/);
      assert.equal(readFileSync(file("stairs"), "utf8"), meanwhile);
    });
    it("a gate that fails is as if there were no block, with a line that says so; only an end is refused", async () => {
      const chat = await chatOf();
      const first = await chat.page({ action: "write", text: block(...FRAME) });
      const { normalize } = path;
      mock.method(path, "normalize", (file: string) => { if (file === values) throw new Error("out of order"); return normalize(file); });
      const second = await chat.page({ action: "write", text: block(...FRAME).replace("0.588", "27.5"), revision: revisionIn(first) });
      passes(second);
      assert.match(second.text, /^Written, revision \w{12}\..*\nThe premise block was not checked: out of order$/);
      const picked = await chat.pick({});
      passes(picked);
      assert.match(picked.structuredContent.warnings.join(), /The premise block was not checked: out of order/);
      refused(await chat.page({ action: "end", revision: revisionIn(second) }), /^Not done: out of order\.$/);
      assert.ok(existsSync(file("stairs")));
    });
    it("a disk that does not answer holds up no write and no pick for long", { timeout: 20_000 }, async () => {
      measured("c0b", ray(667));
      const labels = { "model-router.category": "orche", "model-router.work": "world-streaming-hitch" };
      const named = await chatOf({ labels });
      const free = await (await chatOf({ workspaceId: "elsewhere" })).pick({});
      const first = await named.page({ action: "write", text: block(...FRAME, RAY) });
      refused(await named.pick({}), /assumed 225 m/);
      const alive = setInterval(() => {}, 100);
      const never = (name: "stat" | "lstat", which: (file: string) => boolean) => {
        const real = fsPromises[name] as (...args: any[]) => Promise<any>;
        mock.method(fsPromises, name, (file: string, ...more: any[]) => (which(String(file)) ? new Promise(() => {}) : real(file, ...more)));
        syncBuiltinESMExports();
      };
      try {
        never("lstat", (file) => file === values);
        const [written, picked] = await Promise.all([
          named.page({ action: "write", text: `${block(...FRAME, RAY)}\nMore.`, revision: revisionIn(first) }),
          named.pick({}),
        ]);
        for (const [result, says] of [[written, "Values not read"], [picked, "The premise block was not checked"]] as const) (passes(result), assert.match(result.text, new RegExp(`${says}: .*premise-values was not read within 2 s`)));
        refused(await named.page({ action: "write", text: block(...FRAME, RAY.replace("225", "667")), revision: revisionIn(written) }), /assume C\.ray_max: changed or removed/);
        // Nobody knows yet whether there is a block, so the answer is that of a chat without one.
        never("stat", (file) => file.endsWith(".git"));
        assert.deepEqual(await named.pick({}), free);
      } finally {
        clearInterval(alive);
        mock.restoreAll();
        syncBuiltinESMExports();
      }
    });
    it("the project of a folder is looked for only for a chat on a named work", async () => {
      const looked = mock.method(fsPromises, "stat").mock;
      syncBuiltinESMExports();
      try {
        const count = async (own: Tools, input: object = {}) => {
          const chat = await chatOf(own);
          looked.resetCalls();
          await chat.pick(input);
          return looked.calls.filter(({ arguments: [file] }) => String(file).endsWith(".git")).length;
        };
        assert.equal(await count({}), 0);
        assert.equal(await count({ labels: { ...forUnit, "model-router.work": "x" } }), 0);
        assert.ok((await count({ labels: { "model-router.category": "orche", "model-router.work": "x" } })) > 0);
      } finally {
        mock.restoreAll();
        syncBuiltinESMExports();
      }
    });
    it("a gate that is broken lets picks through and says so", async () => {
      const text = block(...FRAME, RAY);
      passes(await write(text));
      const good = await (await chatOf()).pick({});
      passes(good);
      writeFileSync(path.join(values, "c0b.values.json"), "{ broken");
      const chat = await chatOf();
      const picked = await chat.pick({});
      passes(picked);
      assert.match(picked.text, /c0b\.values\.json/);
      assert.match(picked.structuredContent.warnings.join(), /c0b\.values\.json/);
      const written = await write(`${text}\nMore.`);
      passes(written);
      assert.match(written.text, /Values not read: c0b\.values\.json/);
      for (const broken of [block(...FRAME, "kill C.x"), "```premise\nvalues x"]) {
        page("stairs", broken);
        const passed = await (await chatOf()).pick({});
        passes(passed);
        assert.match(passed.text, /premise block/);
      }
    });
    it("without a block both tools answer to the letter as before", async () => {
      const chat = await chatOf();
      const free = await chat.pick({});
      assert.equal(free.text, "1. Opus (claude/claude-opus-5-6, mode=auto, thinking=high) — " + free.structuredContent.picks[0].reason + `\ncreate_agent input for pick 1 (add title and initialPrompt): {"provider":"claude/claude-opus-5-6","settings":{"modeId":"auto","thinkingOptionId":"high"},"labels":{"mr":"dev:delegated"}}`);
      const R = (text: string) => text.replace(/revision \w{12}/i, "revision R");
      // Rules and past events, as in the user's own pages: no such sentence is a row.
      const prose = "| P0: page per area from a worker | stopped at its kill lines (`p0.md`) |\nRefuses: kill row without today's value + source; the `premise` block (goal / assume / kill).\n```text\nkill x\n```";
      const written = await chat.page({ action: "write", text: prose });
      const says = "Written, revision R. All orche sessions here share this page. From your next turn on: Edits and commands are refused here. Delegate if permitted or report back.";
      assert.equal(R(written.text), says);
      assert.deepEqual(await chat.pick({}), free);
      const again = await chat.page({ action: "write", text: `${prose}\n`, revision: revisionIn(written) });
      assert.deepEqual({ ...again, text: R(again.text) }, { text: says });
      assert.equal((await chat.page({ action: "write", text: "x", revision: "0" })).text, "Not done: that is not the revision of the page as it now stands. Read it again before you change it.");
      assert.equal((await chat.page({ action: "write", text: "x" })).text, "Not done: there is a work page already. To replace it, read it and pass its revision.");
    });
  });
  it("an agent a queue session picks gets a mode nobody has to answer for", async () => {
    const modes = async (labels: object, input: object) => {
      const picked = await start({ agent: { provider: "claude", labels } }).pick({ count: 3, ...input });
      return Object.fromEntries(picked.structuredContent.picks.map((p: any) => [p.provider, p.modeId]));
    };
    const queue = { "model-router.category": "orche", "sq.run": "1" };
    assert.deepEqual(await modes({}, { role: "reader", readOnly: true }), { claude: "plan", antigravity: "plan", codex: "full-access" });
    assert.deepEqual(await modes(queue, { role: "reader", readOnly: true }), { claude: "plan", antigravity: "full-access", codex: "full-access" });
    assert.deepEqual(await modes(queue, {}), { claude: "auto", antigravity: "full-access", codex: "full-access" });
  });
  it("equal text in two workspaces has distinct revisions", async () => {
    page("stairs", "같은 글");
    page("ramp", "같은 글");
    const tool = await toolOf(startChat(), "a");
    const other = await toolOf(start({ agent: { provider: "claude", workspaceId: "ramp" } }), "b", "ramp");
    const [stairs, ramp] = [revisionIn(await tool({ action: "read" })), revisionIn(await other({ action: "read" }))];
    assert.notEqual(stairs, ramp);
    assert.match((await other({ action: "end", revision: stairs })).text, /not the revision/);
    assert.equal((await other({ action: "end", revision: ramp })).isError, undefined);
  });
  it("a change whose answer was lost, as at a plugin reload, is plain when the chat tries it again", async () => {
    const tool = await toolOf(startChat(), "a");
    const first = revisionIn(await tool({ action: "write", text: "하나" }));
    await tool({ action: "write", text: "둘", revision: first });
    assert.match((await tool({ action: "write", text: "둘", revision: first })).text, /^Not done: that is not the revision .*Read it again/);
    const read = await tool({ action: "read" });
    assert.match(read.text, /둘$/);
    const end = { action: "end", revision: revisionIn(read) };
    await tool(end);
    assert.equal((await tool(end)).text, "Not done: there is no work page.");
  });
  it("bytes that are no text still count: two broken pages that read the same are two revisions", async () => {
    page("stairs", "");
    writeFileSync(file("stairs"), Buffer.from([0x61, 0xff]));
    const tool = await toolOf(startChat(), "a");
    const read = await tool({ action: "read" });
    writeFileSync(file("stairs"), Buffer.from([0x61, 0xfe]));
    assert.equal((await tool({ action: "read" })).text.split("\n").at(-1), read.text.split("\n").at(-1));
    assert.match((await tool({ action: "end", revision: revisionIn(read) })).text, /not the revision/);
    assert.equal(existsSync(file("stairs")), true);
  });
  it("no more of a page is read than tells that it is too long", async () => {
    page("stairs", "");
    // Node refuses to read a whole file of this size, with another message.
    truncateSync(file("stairs"), 2 ** 31 + 1);
    const plugin = startChat();
    const says = /more than the 6000 bytes allowed/;
    const tool = await toolOf(plugin, "a");
    for (const input of [{ action: "read" }, { action: "write", text: "x" }, { action: "end", revision: "x" }]) assert.match((await tool(input)).text, says);
    assert.equal((await plugin.pick({ category: "orche" })).isError, false);
    await plugin.open();
    assert.match(plugin.errors().join("\n"), says);
  });
});

const TYPED = "msg_1798000000000_a1b2c3";
const saved = () => (existsSync(memoryFile) ? JSON.parse(readFileSync(memoryFile, "utf8")).entries : []);
const memoryOf = (request: any): string => (request.appendSystemPrompt ?? []).filter((text: string) => text.startsWith("Standing memory:")).join("|");
const parent = { "paseo.parent-agent-id": "p" };

describe("remember_instruction", () => {
  it("holds at once only when the latest user message ID says the user typed it, and auto-records provenance", async () => {
    const cases: [string | undefined, string][] = [
      [TYPED, "active"],
      ["draft_msg_1798000000000_a1b2c3:initial-message", "active"],
      ["staff-1798000000000-a1b2c3", "active"],
      ["staff-1798000000000-a1b2c3-same", "active"],
      ["staff-1798000000000-a1b2c3-queued", "active"],
      ["1a1ae939-50ed-4166-a44d-69587357395d", "pending"],
      ["model-router-move-a-1798000000000", "pending"],
      ["msg_1798000000000_a1b2c3:other", "pending"],
      ["x-msg_1798000000000_a1b2c3", "pending"],
      ["", "pending"],
      [undefined, "pending"],
    ];
    for (const [id, status] of cases) {
      const result = await start({ messages: [[id, "음,  앞으로\n짧게 답해"]] }).remember({});
      assert.equal(result.structuredContent.status, status, String(id));
      const [entry] = saved();
      assert.deepEqual(
        [entry.status, entry.source.kind, entry.source.messageId, entry.source.quote],
        status === "active" ? ["active", "said", id, "음, 앞으로 짧게 답해"] : ["pending", "inferred", undefined, undefined],
        String(id),
      );
      rmSync(memoryFile);
      mock.restoreAll();
    }
  });
  it("is a candidate when no user message exists, when the latest message is automated after a typed turn, when unreadable, or when inferred", async () => {
    const cases: [World, object][] = [
      [{ messages: [] }, {}],
      [{ messages: "unreadable" }, {}],
      // An automated/heartbeat turn after an earlier typed turn must NOT inherit the earlier turn's typed ID.
      [{ messages: [[TYPED, "앞으로 짧게"], ["1a1ae939-50ed-4166-a44d-69587357395d", "Schedule fired"]] }, {}],
      [{ messages: [[TYPED, "앞으로 짧게"]] }, { inferred: true }],
    ];
    for (const [world, input] of cases) {
      const plugin = start(world);
      const result = await plugin.remember(input);
      assert.equal(result.structuredContent.status, "pending", JSON.stringify(world));
      assert.match(result.text, /reaches no session until the user approves/);
      assert.doesNotMatch(memoryOf(await plugin.open({ metadata: { "model-router.category": "dev" } })), /답은 짧게/);
      rmSync(memoryFile);
      mock.restoreAll();
    }
  });
  it("accepts short typed user replies without quote friction and truncates very long provenance messages", async () => {
    const plugin = start({ messages: [[TYPED, "ㅇㅇ"]] });
    const shortRes = await plugin.remember({});
    assert.equal(shortRes.structuredContent.status, "active");
    assert.equal(shortRes.structuredContent.message, shortRes.text);
    assert.equal(saved()[0].source.quote, "ㅇㅇ");

    rmSync(memoryFile);
    mock.restoreAll();
    const longMsg = "😀".repeat(200);
    const plugin2 = start({ messages: [[TYPED, longMsg]] });
    await plugin2.remember({ text: "긴 메시지 출처" });
    const q = saved()[0].source.quote as string;
    assert.equal(Array.from(q).length, 160);
    assert.ok(q.endsWith("…"));
    assert.equal(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(q), false, "truncation must never split a surrogate pair");
  });
  it("never inherits an earlier typed turn when the latest turn is a heartbeat, agent_finished, or widened page", async () => {
    // Heartbeat / agent_finished turns are projected as tool_call rows (no user_message) in Paseo's daemon.
    for (const toolName of ["heartbeat", "agent_message", "agent_finished"]) {
      const plugin = start({
        timeline: [
          { turnId: "t1", item: { type: "user_message", clientMessageId: TYPED, text: "이전 사람 입력" } },
          { turnId: "t1", item: { type: "assistant_message", text: "알겠습니다" } },
          { turnId: "t2", item: { type: "tool_call", name: toolName } },
          { turnId: "t2", item: { type: "assistant_message", text: "자동 턴 응답" } },
        ],
      });
      const res = await plugin.remember({ text: `자동 턴 기억 ${toolName}` });
      assert.equal(res.structuredContent.status, "pending", toolName);
      assert.equal(saved()[0].source.quote, undefined, toolName);
      rmSync(memoryFile, { force: true });
      mock.restoreAll();
    }

    // Typed turn with an agent_finished notification steered into the SAME turn still counts as typed.
    const sameTurn = start({
      timeline: [
        { turnId: "t1", item: { type: "user_message", clientMessageId: TYPED, text: "앞으로 짧게" } },
        { turnId: "t1", item: { type: "tool_call", name: "agent_finished" } },
        { turnId: "t1", item: { type: "assistant_message", text: "확인" } },
      ],
    });
    const ok = await sameTurn.remember({ text: "같은 턴 스티어링" });
    assert.equal(ok.structuredContent.status, "active");
    assert.equal(saved()[0].source.quote, "앞으로 짧게");
  });
  it("shows a row in the chat; a press there undoes it and shows the row again", async () => {
    const plugin = start({ messages: [[TYPED, "앞으로 짧게"]] });
    await plugin.remember({});
    const [entry] = saved();
    const [row] = plugin.rows;
    assert.deepEqual([row.agentId, row.type, row.id, row.kind, row.version], ["a", "plugin", `memory-${entry.id}-1`, "memory", 1]);
    assert.deepEqual(row.data, { rowId: row.id, text: "답은 짧게", entry });
    const press = { change: { kind: "undo", id: entry.id, rev: 1 }, row: { agentId: "a", rowId: row.id, text: "답은 짧게" } };
    assert.deepEqual(await plugin.call("memory.change", press), { status: "done" });
    assert.deepEqual(saved(), []);
    assert.deepEqual([plugin.rows[1].id, plugin.rows[1].data.entry, plugin.rows[1].data.text], [row.id, null, "답은 짧게"]);
    assert.equal((await plugin.call("memory.change", press)).status, "refused");
  });
  it("a press that saw an older state shows the row with nothing to press; one refused for another reason can be pressed again", async () => {
    const plugin = start({ messages: [[TYPED, "앞으로 짧게"]] });
    await plugin.remember({});
    const [entry] = saved();
    await plugin.call("memory.change", { change: { kind: "edit", id: entry.id, rev: 1, text: "답은 길게", category: "dev", project: null } });
    const row = { agentId: "a", rowId: plugin.rows[0].id, text: "답은 짧게" };
    const press = (rev: number) => plugin.call("memory.change", { change: { kind: "undo", id: entry.id, rev }, row });
    assert.equal((await press(1)).status, "refused");
    assert.deepEqual([plugin.rows[1].data.entry.text, plugin.rows[1].data.stale], ["답은 길게", true]);
    // The undo would bring back what is there again: nothing changed since the row was shown.
    await plugin.remember({});
    assert.equal((await press(2)).status, "refused");
    assert.deepEqual([plugin.rows[3].data.entry.text, plugin.rows[3].data.stale], ["답은 길게", undefined]);
  });
  it("a candidate for a replacement says what it would replace, and is approved in the chat", async () => {
    const plugin = start({ messages: [[TYPED, "앞으로 짧게"]] });
    await plugin.remember({});
    const [old] = saved();
    await plugin.remember({ text: "답은 길게", inferred: true, replaces: old.id });
    const { data } = plugin.rows[1];
    assert.equal(data.replacing, "답은 짧게");
    await plugin.call("memory.change", { change: { kind: "approve", id: data.entry.id, rev: data.entry.rev }, row: { agentId: "a", rowId: data.rowId, text: data.text } });
    assert.deepEqual([plugin.rows[2].id, plugin.rows[2].data.entry.id, plugin.rows[2].data.entry.status], [data.rowId, old.id, "active"]);
    assert.deepEqual(saved().map((entry: any) => entry.text), ["답은 길게"]);
  });
  it("an instruction for one kind of work does not replace one for all of them; the agent is told to record a new one", async () => {
    const plugin = start({ messages: [[TYPED, "앞으로 짧게"]] });
    await plugin.remember({ category: "common" });
    const [old] = saved();
    const result = await plugin.remember({ text: "답은 길게", replaces: old.id });
    assert.equal(result.isError, true);
    assert.match(result.text, /\(common, every project\)\. Record a new entry, without `replaces`\. Correct the call, or tell the user\.$/);
    assert.deepEqual(saved(), [old]);
  });
  it("the agent is asked to correct a call only where another call can be right", async () => {
    const plugin = start({ messages: [[TYPED, "앞으로 짧게"]] });
    await plugin.remember({});
    assert.match((await plugin.remember({ text: "답은 길게", replaces: "nobody" })).text, / Correct the call, or tell the user\.$/);
    for (const input of [{}, { text: "존댓말", scope: "project" }]) {
      const { text } = await plugin.remember(input);
      assert.match(text, /^Not recorded: .* Tell the user\.$/);
      assert.doesNotMatch(text, /Correct the call/);
    }
  });
  it("a candidate says what it would replace only while its approval would", async () => {
    const plugin = start({ messages: [[TYPED, "앞으로 짧게"]] });
    await plugin.remember({});
    const [old] = saved();
    await plugin.call("memory.change", { change: { kind: "edit", id: old.id, rev: 1, text: old.text, category: "dev", project: null } });
    await plugin.remember({ text: "답은 길게", inferred: true, replaces: old.id });
    assert.equal(plugin.rows[1].data.replacing, "답은 짧게");
    const [{ data }] = plugin.rows.slice(1);
    await plugin.call("memory.change", { change: { kind: "edit", id: old.id, rev: 2, text: old.text, category: "common", project: null } });
    await plugin.call("memory.change", { change: { kind: "approve", id: data.entry.id, rev: 9 }, row: { agentId: "a", rowId: data.rowId, text: data.text } });
    assert.equal(plugin.rows[2].data.replacing, undefined);
  });
  it("one project means the session's repository; outside of any, nothing is recorded for all of them instead", async () => {
    const shop = path.join(home, "Shop");
    mkdirSync(path.join(shop, ".git"), { recursive: true });
    const plugin = start({ messages: [[TYPED, "앞으로 짧게"]] });
    await plugin.remember({ scope: "project" }, shop);
    assert.match(saved()[0].project, /\/shop\/\.git$/i);
    const nowhere = await plugin.remember({ scope: "project", text: "존댓말" });
    assert.equal(nowhere.isError, true);
    assert.equal(saved().length, 1);
    const { entries, projects } = await plugin.call("memory.list", {});
    assert.deepEqual([entries, projects], [saved(), [saved()[0].project]]);
  });
});

describe("forget_instruction", () => {
  it("removes an entry on a human-typed turn when text matches, shows an undoable removed row, and restores on undo", async () => {
    const plugin = start({ messages: [[TYPED, "앞으로 짧게 답해줘"], [TYPED, "그거 지워"]] });
    await plugin.remember({});
    const [entry] = saved();

    // Edited entry text -> refused with current text so stale/edited entries cannot be deleted silently
    await plugin.call("memory.change", { change: { kind: "edit", id: entry.id, rev: 1, text: "답은 두 줄로", category: "dev", project: null } });
    const staleText = await plugin.forget({ id: entry.id, text: "답은 짧게" });
    assert.equal(staleText.isError, true);
    assert.match(staleText.text, /답은 두 줄로.*Correct the call/);
    assert.equal(saved().length, 1);

    // Matching current text on a short human-typed turn -> removes entry, appends undoable row with auto provenance
    const ok = await plugin.forget({ id: entry.id, text: "답은 두 줄로" });
    assert.equal(ok.isError, undefined);
    assert.equal(ok.structuredContent.status, "removed");
    assert.equal(ok.structuredContent.id, entry.id);
    assert.equal(ok.structuredContent.message, ok.text);
    assert.match(ok.text, /Stop following it here too/);
    assert.deepEqual(saved(), []);
    const lastRow = plugin.rows.at(-1);
    assert.deepEqual(
      [lastRow.id, lastRow.data.entry, lastRow.data.text, lastRow.data.removed],
      [`memory-forget-${entry.id}-2`, null, "답은 두 줄로", { category: "dev", project: null, quote: "그거 지워" }],
    );
    assert.doesNotMatch(memoryOf(await plugin.open({ metadata: { "model-router.category": "dev" } })), /답은 두 줄로/);

    // Pressing undo on the removed row sends `add` and restores the entry
    const undo = await plugin.call("memory.change", {
      change: {
        kind: "add",
        text: lastRow.data.text,
        category: lastRow.data.removed.category,
        project: lastRow.data.removed.project,
      },
      row: { agentId: "a", rowId: lastRow.id, text: lastRow.data.text },
    });
    assert.deepEqual(undo, { status: "done" });
    assert.equal(saved().length, 1);
    assert.equal(saved()[0].text, "답은 두 줄로");
    assert.equal(plugin.rows.at(-1).data.entry.text, "답은 두 줄로");
    assert.equal(plugin.rows.at(-1).data.removed, undefined);

    // Missing ID -> correctable error
    const missing = await plugin.forget({ id: "nobody" });
    assert.equal(missing.isError, true);
    assert.match(missing.text, /Correct the call/);
  });

  it("removes a pending candidate or an entry targeted by a candidate, and handles unreadable timelines cleanly", async () => {
    const plugin = start({ messages: [[TYPED, "앞으로 짧게 답해줘"], [TYPED, "지워줘"]] });
    await plugin.remember({});
    const [activeEntry] = saved();
    await plugin.remember({ text: "답은 길게", inferred: true, replaces: activeEntry.id });
    const pendingCandidate = saved().find((e: any) => e.status === "pending")!;

    // Removing the active target leaves the pending candidate standing on its own
    const removedActive = await plugin.forget({ id: activeEntry.id, text: activeEntry.text });
    assert.equal(removedActive.structuredContent.status, "removed");
    assert.deepEqual(saved().map((e: any) => e.id), [pendingCandidate.id]);

    // Removing the pending candidate itself works too
    const removedCand = await plugin.forget({ id: pendingCandidate.id, text: pendingCandidate.text });
    assert.equal(removedCand.structuredContent.status, "removed");
    assert.deepEqual(saved(), []);

    // Unreadable timeline -> non-correctable error pointing to memory screen
    rmSync(memoryFile, { force: true });
    mock.restoreAll();
    const unreadable = start({ messages: "unreadable" });
    const res = await unreadable.forget({ id: "x1", text: "답은 짧게" });
    assert.equal(res.isError, true);
    assert.doesNotMatch(res.text, /Correct the call/);
    assert.match(res.text, /memory screen/);
  });

  it("refuses to remove on an automated/heartbeat turn (even after an earlier typed turn) or from another project", async () => {
    const shop = path.join(home, "ShopForget");
    const other = path.join(home, "OtherForget");
    for (const dir of [shop, other]) mkdirSync(path.join(dir, ".git"), { recursive: true });

    // Create entry during a typed turn
    const plugin1 = start({ messages: [[TYPED, "앞으로 짧게 답해줘"]] });
    await plugin1.remember({ scope: "project" }, shop);
    const [entry] = saved();
    mock.restoreAll();

    // Latest turn is a heartbeat tool_call after an earlier typed turn -> refused (never inherits t1!)
    const heartbeatTurn = start({
      timeline: [
        { turnId: "t1", item: { type: "user_message", clientMessageId: TYPED, text: "앞으로 짧게 답해줘" } },
        { turnId: "t2", item: { type: "tool_call", name: "heartbeat" } },
      ],
    });
    const refusedHb = await heartbeatTurn.forget({ id: entry.id, text: entry.text }, shop);
    assert.equal(refusedHb.isError, true);
    assert.match(refusedHb.text, /not triggered by a message typed by the user/);
    assert.equal(saved().length, 1);
    mock.restoreAll();

    // Widened page returning BOTH t1 (typed) and t2 (heartbeat without user_message) -> newest turnId filter still refuses
    const widened = start({
      timeline: [
        { turnId: "t1", item: { type: "user_message", clientMessageId: TYPED, text: "앞으로 짧게 답해줘" } },
        { turnId: "t1", item: { type: "tool_call", name: "long_tool" } },
        { turnId: "t2", item: { type: "tool_call", name: "agent_finished" } },
      ],
    });
    const refusedWidened = await widened.forget({ id: entry.id, text: entry.text }, shop);
    assert.equal(refusedWidened.isError, true);
    assert.equal(saved().length, 1);
    mock.restoreAll();

    // Latest message is a CLI/queue bare-UUID user_message after an earlier typed turn -> refused
    const autoTurn = start({
      messages: [
        [TYPED, "앞으로 짧게 답해줘"],
        ["1a1ae939-50ed-4166-a44d-69587357395d", "Schedule fired"],
      ],
    });
    const refusedAuto = await autoTurn.forget({ id: entry.id, text: entry.text }, shop);
    assert.equal(refusedAuto.isError, true);
    assert.match(refusedAuto.text, /not triggered by a message typed by the user/);
    assert.equal(saved().length, 1);
    mock.restoreAll();

    // Human-typed turn in another project -> refused; same project -> succeeds
    const typedTurn = start({ messages: [[TYPED, "지워"]] });
    const wrongProject = await typedTurn.forget({ id: entry.id, text: entry.text }, other);
    assert.equal(wrongProject.isError, true);
    assert.match(wrongProject.text, /another project/);
    assert.equal(saved().length, 1);

    const rightProject = await typedTurn.forget({ id: entry.id, text: entry.text }, shop);
    assert.equal(rightProject.structuredContent.status, "removed");
    assert.deepEqual(saved(), []);
  });
});

describe("the standing memory a session opens with", () => {
  const SHOP = path.join(home, "Shop2");
  const OTHER = path.join(home, "Other");
  /** One active entry per category and project, named after them, and a candidate. */
  async function filled() {
    for (const folder of [SHOP, OTHER]) mkdirSync(path.join(folder, ".git"), { recursive: true });
    const plugin = start({ messages: [[TYPED, "앞으로 짧게"]] });
    for (const category of ["dev", "art", "common"]) {
      await plugin.remember({ text: `${category}-all`, category });
      await plugin.remember({ text: `${category}-shop`, category, scope: "project" }, SHOP);
    }
    await plugin.remember({ text: "candidate", category: "common", inferred: true });
    return plugin;
  }
  const texts = (request: any) => [...memoryOf(request).matchAll(/^- \[[0-9a-f]{6} \| [^\]]+\] (.+)$/gm)].map((match) => match[1]);
  const as = (category: string) => ({ "model-router.category": category });
  it("goes by category and project, for the user's chats and what answers to them", async () => {
    const plugin = await filled();
    for (const labels of [{}, parent]) {
      const table: [string, string, string[]][] = [
        ["dev", SHOP, ["dev-all", "dev-shop", "common-all", "common-shop"]],
        ["dev", OTHER, ["dev-all", "common-all"]],
        ["art", SHOP, ["art-all", "art-shop", "common-all", "common-shop"]],
        ["writing", SHOP, ["common-all", "common-shop"]],
        ["orche", home, ["common-all"]],
      ];
      for (const [category, cwd, expected] of table) {
        const request = await plugin.open({ labels, cwd, metadata: as(category) });
        assert.deepEqual(texts(request), expected, `${category} ${cwd}`);
        assert.match(memoryOf(request), /grant no permission.*rules of the repository.*rank above.*replaces any earlier list/);
      }
    }
  });
  it("queue workers, background helpers and history opens get none", async () => {
    const plugin = await filled();
    for (const request of [{ labels: { "sq.run": "1" } }, { background: true }, { purpose: "history" }]) {
      assert.doesNotMatch(JSON.stringify(await plugin.open({ cwd: SHOP, metadata: as("dev"), ...request })), /Standing memory: (what|none)|-all|-shop/);
    }
  });
  it("without an entry, says that an earlier list no longer holds", async () => {
    assert.match(memoryOf(await start({}).open()), /^Standing memory: none is recorded.*earlier list.*no longer holds\.$/);
  });
  it("a file that cannot be read gives none, is logged and left as it is; the tool and the screen say so", async () => {
    for (const text of ["{ broken", '{"version":2,"entries":[]}']) {
      mkdirSync(path.dirname(memoryFile), { recursive: true });
      writeFileSync(memoryFile, text);
      const plugin = start({ messages: [[TYPED, "앞으로 짧게"]] });
      const request = await plugin.open();
      assert.equal(memoryOf(request), "");
      assert.match(request.appendSystemPrompt[0], /Model Router is active/);
      assert.match(plugin.errors().join(), /standing memory skipped/);
      const result = await plugin.remember({});
      assert.equal(result.isError, true);
      assert.match(result.text, /^Not recorded: 기억 파일이 깨졌거나/);
      await assert.rejects(plugin.call("memory.list", {}), /깨졌거나/);
      await assert.rejects(plugin.call("memory.change", { change: { kind: "add", text: "x", category: "dev", project: null } }), /깨졌거나/);
      assert.equal(readFileSync(memoryFile, "utf8"), text);
      assert.deepEqual(plugin.rows, []);
      mock.restoreAll();
    }
  });
  it("a file made too large from outside gives none rather than a part", async () => {
    const entry = { rev: 1, category: "common", project: null, status: "active", source: { kind: "manual", at: "" } };
    mkdirSync(path.dirname(memoryFile), { recursive: true });
    writeFileSync(memoryFile, JSON.stringify({ version: 1, entries: Array.from({ length: 11 }, (_, index) => ({ ...entry, id: `e${index}`, text: "가".repeat(290) })) }));
    const plugin = start({});
    assert.equal(memoryOf(await plugin.open()), "");
    assert.match(plugin.errors().join(), /at most 3000/);
  });
});

describe("agent creation", () => {
  it("refuses a blocked provider, except for internal and bypassing requests", async () => {
    const plugin = start({ policy: { blockedProviders: ["Codex"] } });
    await assert.rejects(plugin.create({ provider: "codex" }), /is blocked/);
    assert.equal((await plugin.create({ provider: "codex", internal: true })).config.provider, "codex");
    assert.equal((await plugin.create({ provider: "codex" }, { metadata: { "model-router.bypass": true } })).config.provider, "codex");
  });
  it("leaves a model at its floor alone unless automatic fallback is on", async () => {
    const request = await start({ left: { claude: 1 } }).create({ model: "claude-opus-5-6" });
    assert.equal(request.config.model, "claude-opus-5-6");
    assert.deepEqual(request.metadata, { "model-router.createdModel": "claude-opus-5-6" });
  });
  it("automatic fallback replaces the whole profile and records from where and why", async () => {
    const request = await start({ policy: { createGuardMode: "auto-fallback" }, left: { claude: 1 } }).create({
      model: "claude-opus-5-6", modeId: "auto", thinkingOptionId: "high", providerOptions: { mine: 1 }, featureValues: { x: 1 }, title: "kept",
    });
    const { toolPolicy, ...config } = request.config;
    assert.ok(toolPolicy, "the tools approved beforehand go to the session as it is created");
    assert.deepEqual(config, {
      provider: "antigravity", model: "gemini-4-neon", modeId: "full-access", thinkingOptionId: undefined, providerOptions: { fast: true }, title: "kept",
    });
    assert.deepEqual(request.metadata, {
      "model-router.reroutedFrom": "claude/claude-opus-5-6",
      "model-router.rerouteReason": "weekly quota <= 3%",
      "model-router.createdModel": "gemini-4-neon",
    });
  });
  it("automatic fallback keeps a chat that asks before it writes one that asks, on Codex too, as an orchestrator is created", async () => {
    const createdFor = async (left: object, modeId?: string) => {
      const { config } = await start({ policy: { createGuardMode: "auto-fallback" }, left }).create({ model: "claude-opus-5-6", modeId });
      return [config.provider, config.modeId];
    };
    assert.deepEqual(await createdFor({ claude: 1 }, "default"), ["antigravity", "default"]);
    assert.deepEqual(await createdFor({ claude: 1, gemini: 1 }, "default"), ["codex", "read-only"]);
    assert.deepEqual(await createdFor({ claude: 1, gemini: 1 }, "bypassPermissions"), ["codex", "full-access"]);
    assert.deepEqual(await createdFor({ claude: 1, gemini: 1 }), ["codex", "full-access"]);
  });
  it("automatic fallback stays in the category the user picked for the chat", async () => {
    const lists = ruleLists({ art: [{ profileId: "astra", enabled: true, roles: ["primary"] }] });
    const plugin = start({ policy: { createGuardMode: "auto-fallback", entries: lists }, left: { claude: 1 } });
    const createdFor = async (metadata: object) => (await plugin.create({ model: "claude-opus-5-6" }, { metadata })).config.provider;
    assert.equal(await createdFor({}), "antigravity");
    assert.equal(await createdFor({ "model-router.category": "art" }), "codex");
  });
  it("automatic fallback gives an agent that only reads no model that asks before it writes", async () => {
    const createdFor = async (left: object, config: object) => {
      const { provider, modeId } = (await start({ policy: { createGuardMode: "auto-fallback" }, left }).create({ ...config, modeId: "plan" })).config;
      return [provider, modeId];
    };
    // Antigravity has quota left, but its plan mode asks.
    assert.deepEqual(await createdFor({ claude: 1 }, { model: "claude-opus-5-6" }), ["claude", "plan"]);
    assert.deepEqual(await createdFor({ gemini: 1 }, { provider: "antigravity", model: "gemini-4-neon" }), ["claude", "plan"]);
  });
  it("the tool diet applies to the request the guard let through", async () => {
    const request = await start({}).create({ model: "claude-opus-5-6" }, { env: { MODEL_ROUTER_DISALLOWED_TOOLS: "Agent" } });
    assert.deepEqual(request.config.providerOptions.disallowedTools, ["Agent"]);
  });
  it("Paseo's tools are approved beforehand, but not for a session that only reads, also when the guard moves it", async () => {
    const approved = async (left: object, config: object) => {
      const { provider, toolPolicy } = (await start({ policy: { createGuardMode: "auto-fallback" }, left }).create(config)).config;
      return [provider, toolPolicy?.preapproved.some(({ tool }: { tool: string }) => tool === "create_agent") ?? false];
    };
    assert.deepEqual(await approved({}, { model: "claude-opus-5-6", modeId: "default" }), ["claude", true]);
    assert.deepEqual(await approved({ claude: 1 }, { model: "claude-opus-5-6", modeId: "default" }), ["antigravity", true]);
    assert.deepEqual(await approved({}, { model: "claude-opus-5-6", modeId: "plan" }), ["claude", false]);
    assert.deepEqual(await approved({ gemini: 1 }, { provider: "antigravity", model: "gemini-4-neon", modeId: "plan" }), ["claude", false]);
  });
});

describe("after a turn", () => {
  const allOut = { claude: 1, gemini: 1, codex: 1 };
  it("a chat with quota left stays", async () => {
    const plugin = start({});
    await plugin.turnEnds();
    assert.deepEqual([plugin.notes, plugin.errors()], [[], []]);
  });
  it("a category whose list does not hold the chat's model moves nothing by itself", async () => {
    const lists = ruleLists({ art: [{ profileId: "astra", enabled: true, roles: ["primary"] }] });
    const plugin = start({ policy: { entries: lists }, agent: { metadata: { "model-router.category": "art" } } });
    await plugin.turnEnds();
    assert.deepEqual([plugin.notes, plugin.errors()], [[], []]);
  });
  it("a chat at its floor is moved (here the move fails: there is no daemon)", async () => {
    const plugin = start({ left: { claude: 1 } });
    await plugin.turnEnds();
    assert.match(plugin.errors().join(), /mid-session move failed/);
    // The failure releases the chat: the next turn tries again.
    await plugin.turnEnds();
    assert.equal(plugin.errors().length, 2);
  });
  it("says once that nobody can take over", async () => {
    const world: World = { left: { ...allOut } };
    const plugin = start(world);
    await plugin.turnEnds();
    await plugin.turnEnds();
    assert.deepEqual(plugin.notes.map((note) => note.key), ["handover-none-a"]);
    world.left = {};
    await plugin.turnEnds();
    world.left = allOut;
    await plugin.turnEnds();
    assert.equal(plugin.notes.length, 2);
  });
  it("a tab an agent made for the user counts as the user's chat", async () => {
    const labels = { "paseo.parent-agent-id": "p", "model-router.origin": "root" };
    const plugin = start({ left: { ...allOut }, agent: { labels } });
    await plugin.turnEnds({ parentAgentId: "p" });
    assert.deepEqual(plugin.notes.map((note) => note.key), ["handover-none-a"]);
  });
  it("never touches these", async () => {
    const quiet = async (world: World, agent?: object, outcome?: string) => {
      const plugin = start({ left: allOut, ...world });
      await plugin.turnEnds(agent, outcome);
      assert.deepEqual([plugin.notes, plugin.errors()], [[], []]);
      mock.restoreAll();
    };
    await quiet({}, {}, "canceled");
    await quiet({}, { background: true });
    await quiet({ agent: { labels: { "paseo.parent-agent-id": "p" } } }, { parentAgentId: "p" });
    await quiet({ agent: { labels: { "paseo.parent-agent-id": "p", "model-router.origin": "delegated" } } }, { parentAgentId: "p" });
    await quiet({ agent: { labels: { "model-router.origin": "delegated" } } });
    await quiet({}, { workspaceId: null });
    await quiet({ agent: { labels: { "sq.run": "1" } } });
    await quiet({ agent: { status: "running" } });
    await quiet({ agent: { archivedAt: "2026-12-22" } });
    await quiet({ policy: { midSessionSwitch: "off" } });
    await quiet({ policy: "unreadable" });
  });
});

describe("screens", () => {
  it("a chat at work keeps its category, and the user is told why", async () => {
    const plugin = start({ agent: { status: "running", pendingPermissions: [] } });
    const answer = await plugin.call("category.set", { agentId: "a", category: "art" });
    assert.equal(answer.status, "refused");
    assert.match(answer.reason, /작업 중/);
  });
  it("the preview lists every profile and answers for each category and role", async () => {
    const preview = await start({}).call("router.preview", {});
    assert.deepEqual(preview.effectiveRows.map((row: any) => row.profile.id), ["opus", "neon", "astra"]);
    assert.deepEqual(Object.keys(preview.decisions), ["dev", "art", "writing", "orche"]);
    assert.deepEqual(Object.keys(preview.decisions.art), ["primary", "light", "advisor", "reader"]);
    assert.deepEqual([preview.decisions.dev.primary, preview.decisions.dev.reader].map(({ picks }: any) => [picks[0].profileId, picks[0].modeId === "plan"]), [["opus", false], ["opus", true]]);
    assert.deepEqual(preview.rows.dev.map((row: any) => row.verdict), ["ok", "ok", "ok"]);
    assert.deepEqual(preview.rows.art.map((row: any) => row.verdict), ["off", "off", "off"]);
    assert.equal(preview.poolRemaining.claude.weekly, 80);
    // Which saved policy it was computed from: the screen cannot tell from when it asked.
    assert.equal(preview.policyRevision, "1");
  });
  it("the preview says who takes a chat over from a model switched off, and nobody while running chats are left alone", async () => {
    const policy = { blockedProviders: ["codex"], entries: ruleLists({ dev: [{ profileId: "neon", enabled: false, roles: ["primary"] }] }) };
    const takeovers = async (change: Partial<RouterSettings>) =>
      PreviewSnapshotSchema.parse(JSON.parse(JSON.stringify(await start({ policy: { ...policy, ...change } }).call("router.preview", {})))).takeovers;
    const seen = await takeovers({});
    assert.deepEqual(seen.map(({ provider, model, cause, takers }) => [provider, model, cause, takers.orche.anyone, takers.art.anyone]), [
      ["codex", undefined, "provider-blocked", "opus", null],
      ["antigravity", "gemini-4-neon", "off", "opus", null],
    ]);
    assert.deepEqual(await takeovers({ midSessionSwitch: "off" }), []);
  });
  it("a send to a profile switched off is refused before the daemon is asked", async () => {
    const plugin = start({ policy: { entries: ruleLists({ dev: [{ profileId: "neon", enabled: false, roles: ["primary"] }] }) } });
    await assert.rejects(plugin.call("staff.send", { agentId: "a", profileId: "neon", text: "x", messageId: "m" }), /쓸 수 없습니다/);
  });
  it("one verdict per profile, whatever else is true of it", async () => {
    const plugin = start({
      policy: { blockedProviders: ["codex"], entries: ruleLists({ dev: [{ profileId: "astra", enabled: false, roles: ["primary"] }, { profileId: "neon", enabled: false, roles: ["primary"] }] }) },
      left: { claude: 1, gemini: 1, codex: 1 },
    });
    const { effectiveRows, decisions } = await plugin.call("router.preview", {});
    const verdicts = Object.fromEntries(effectiveRows.map((row: any) => [row.profile.id, row.verdict]));
    assert.deepEqual(verdicts, { astra: "provider-blocked", neon: "off", opus: "at-floor" });
    assert.deepEqual(decisions.dev.primary.picks.map((p: any) => [p.profileId, p.emergencyFallback]), [["opus", true]]);
  });
});

describe("a policy saved while the usage is read counts: what is done goes by the policy as saved then", () => {
  const off = (profileId: string) => ({ entries: ruleLists({ dev: [{ profileId, enabled: false, roles: ["primary"] }] }) });
  it("pick_model does not answer with a profile switched off meanwhile", async () => {
    const plugin = start({});
    plugin.savesWhileUsageIsRead(off("opus"));
    assert.equal((await plugin.pick({})).structuredContent.picks[0].profileId, "neon");
  });
  it("automatic fallback does not go to a profile switched off meanwhile", async () => {
    const plugin = start({ policy: { createGuardMode: "auto-fallback" }, left: { claude: 1 } });
    plugin.savesWhileUsageIsRead(off("neon"));
    assert.equal((await plugin.create({ model: "claude-opus-5-6" })).config.provider, "codex");
  });
  it("a provider blocked meanwhile is refused", async () => {
    const plugin = start({ policy: { createGuardMode: "auto-fallback" }, left: { claude: 1 } });
    plugin.savesWhileUsageIsRead({ blockedProviders: ["claude"] });
    await assert.rejects(plugin.create({ model: "claude-opus-5-6" }), /is blocked/);
  });
  it("a send to a profile switched off meanwhile is refused", async () => {
    const plugin = start({});
    plugin.savesWhileUsageIsRead(off("neon"));
    await assert.rejects(plugin.call("staff.send", { agentId: "a", profileId: "neon", text: "x", messageId: "m" }), /쓸 수 없습니다/);
  });
});

describe("while the policy cannot be read, nothing acts on the defaults", () => {
  it("the screens get an error instead of profiles that look switched on", async () => {
    await assert.rejects(start({ policy: "unreadable" }).call("router.preview", {}), /읽지 못했습니다/);
  });
  it("a send to an employee is refused, for that reason whatever the daemon answers", async () => {
    const send = start({ policy: "unreadable", daemon: "down" }).call("staff.send", { agentId: "a", profileId: "opus", text: "x", messageId: "m" });
    await assert.rejects(send, /읽지 못해/);
  });
  it("an agent is created as asked, Codex too, and the log says it was not checked", async () => {
    const plugin = start({ policy: "unreadable" });
    assert.equal((await plugin.create({ provider: "codex", model: "gpt-6.3-astra" })).config.provider, "codex");
    assert.match(plugin.errors().join(), /created unchecked/);
  });
});

it("what a test said is outside stays so: it can be neither changed nor said again", () => {
  assert.throws(() => Object.assign(outside(), { paseoHome: "/other" }), TypeError);
  assert.throws(() => Object.assign(outside(), { run: async () => ({ stdout: "" }) }), TypeError);
  assert.throws(testOutside, /already set/);
  assert.equal(outside().paseoHome, home);
});

it("a plugin left running asks for no process in 25 hours; the jobs, which only the entry starts, ask the test's own outside", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const hours = async (count: number) => {
      for (let minute = 0; minute < count * 60; minute++) {
        mock.timers.tick(60_000);
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    asked.splice(0);
    start({});
    await hours(25);
    assert.equal(asked.join(), "");
    // The same clock does start the jobs: what is seen above is not that nothing runs.
    stops.push(startBackgroundJobs());
    await hours(1);
    assert.ok(asked.includes("python recorder"), asked.join());
  } finally {
    for (const stop of stops.splice(0)) stop();
    mock.timers.reset();
  }
});
