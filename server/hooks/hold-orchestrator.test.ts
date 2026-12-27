// The hold on the orchestrator of a work, through its two hooks. Pages are read from a folder of the test's own.

import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { testFolder } from "../test-folder.ts";

const home = testFolder();
process.env.PASEO_HOME = home;
writeFileSync(path.join(home, "config.json"), JSON.stringify({ plugins: { "model-router": { path: home } } }));
const { addOrchestratorHold } = await import("./hold-orchestrator.ts");
const { addChatMove } = await import("./move-chat.ts");
const { createWorkPageTool } = await import("./work-page-tool.ts");
const { DEFAULT_ROUTER_SETTINGS } = await import("../../shared/policy.ts");
const pages = path.join(home, "work-pages");
beforeEach(() => {
  mkdirSync(pages, { recursive: true });
  writeFileSync(path.join(pages, "stairs.md"), "계단");
});
afterEach(() => {
  mock.restoreAll();
  rmSync(pages, { recursive: true, force: true });
});

const WORK = "model-router.work";
const root = { "model-router.origin": "root", [WORK]: "stairs" };
const unit = { "model-router.origin": "delegated", [WORK]: "stairs" };
const edit = { kind: "tool", name: "Write", detail: { type: "write", filePath: "a.md" } };
const pick = { kind: "tool", name: "pick_model", mcp: { server: "paseo", tool: "pick_model" } };
const shell = (command: string) => ({ kind: "tool", name: "Bash", detail: { type: "shell", command } });
/** What is asked of Paseo while it does not work. */
interface Broken { record?: boolean; answer?: boolean; mode?: boolean; config?: boolean }

const PROFILES = [
  { id: "opus", name: "Opus", provider: "claude", model: "claude-opus-5-6", modeId: "bypassPermissions" },
  { id: "neon", name: "Neon", provider: "antigravity", model: "gemini-4-neon", modeId: "full-access" },
  { id: "astra", name: "Astra", provider: "codex", model: "gpt-6.3-astra", modeId: "full-access" },
];

function start(record: Record<string, unknown> | null, { provider = "claude", background = false, broken = {} as Broken, id = "a" } = {}) {
  const logged = mock.method(console, "error", () => {}).mock;
  const hooks: Record<string, any> = {};
  const answers: any[] = [];
  const modes: string[][] = [];
  const live = record && { provider, currentModeId: "default", labels: {}, metadata: {}, ...record };
  const agent = { id, provider, background };
  const world = { profiles: PROFILES as object[], whileConnecting: () => {} };
  const paseo = { config: { get: async () => {
    if (broken.config) throw new Error("no config");
    return { config: { agentProfiles: world.profiles } };
  } }, agents: { ref: (id: string) => ({
    refresh: async () => {
      if (broken.record) throw new Error("no record");
      return live && { agent: { ...live } };
    },
    setMetadata: async (patch: object) => void (live && Object.assign(live.metadata, patch)),
    respondToPermission: async (answer: any) => {
      if (broken.answer) throw new Error("already answered");
      answers.push({ id, ...answer });
    },
  }) } };
  const load = () => addOrchestratorHold({ addHook: (name: string, hook: any) => ((hooks[name] = hook), () => {}) } as any, async (id, decide) => {
    if (broken.mode) throw new Error("Finish or stop the current turn");
    world.whileConnecting();
    const change = await decide();
    if (!change) return;
    modes.push([id, change.mode, change.provider]);
    if (live) live.currentModeId = change.mode;
  });
  let stop = load();
  const page = async (input: object) => createWorkPageTool().execute({ work: "stairs", ...input }, { agent, paseo } as any) as Promise<{ text: string; isError?: boolean }>;
  return {
    broken,
    world,
    page,
    /** The chat ends a work, with the revision its page has. */
    ends: async (work = "stairs") => page({ work, action: "end", revision: /^Revision (\w+)/.exec((await page({ work, action: "read" })).text)?.[1] }),
    /** As when the plugin is loaded anew. */
    reload: () => {
      stop();
      stop = load();
    },
    modes,
    live,
    answers,
    logged: () => logged.callCount(),
    /** "allow" or "deny"; undefined = left to the user. */
    asks: async (request: object): Promise<string | undefined> => {
      const before = answers.length;
      await hooks["agent.permission.before"]({ agent, request: { id: "r", provider, ...request } }, { paseo });
      return answers.slice(before)[0]?.response.behavior;
    },
    turnEnds: () => hooks["agent.turn.after"]({ agent, turnId: null, outcome: { kind: "completed" } }, { paseo }) as Promise<void>,
  };
}

describe("what a held chat may do", () => {
  const cases: [string, object, string | undefined][] = [
    ["an edit", { ...edit, detail: { type: "edit", filePath: "a.md" } }, "deny"],
    ["a new file", edit, "deny"],
    ["a command", shell("npm test"), "deny"],
    ["a tool of Paseo's", pick, "allow"],
    ["a command through Paseo's terminals", { ...pick, mcp: { server: "paseo", tool: "send_terminal_keys" } }, "deny"],
    ["a new terminal", { ...pick, mcp: { server: "paseo", tool: "create_terminal" } }, "deny"],
    ["a script of the workspace", { ...pick, mcp: { server: "paseo", tool: "start_workspace_script" } }, "deny"],
    ["a copy out of the asset inbox", { ...pick, mcp: { server: "paseo", tool: "inbox_copy" } }, "deny"],
    ["a page written in Notion", { ...pick, mcp: { server: "paseo", tool: "notion_write" } }, "deny"],
    ["files sent to Notion", { ...pick, mcp: { server: "paseo", tool: "notion_upload_files" } }, "deny"],
    ["a page read there", { ...pick, mcp: { server: "paseo", tool: "notion_read" } }, "allow"],
    ["the asset inbox's list", { ...pick, mcp: { server: "paseo", tool: "inbox_list" } }, "allow"],
    ["its own label, as Claude says it", { ...pick, mcp: { server: "paseo", tool: "update_agent" }, input: { agentId: "a", labels: { "model-router.origin": "delegated" } } }, "deny"],
    ["any label, as Codex says it: not at all", { ...pick, mcp: { server: "paseo", tool: "update_agent" }, input: { mode: "form", requestedSchema: null, url: null } }, "deny"],
    ["the mode of a unit", { ...pick, mcp: { server: "paseo", tool: "set_agent_mode" } }, "allow"],
    ["a tool of another MCP server", { ...pick, mcp: { server: "unity-mcp", tool: "Unity_RunCommand" } }, "deny"],
    ["one that is said to read", { ...pick, mcp: { server: "unity-mcp", tool: "x" }, detail: { type: "read", filePath: "a" } }, "deny"],
    ["a tool that only has the name of one of Paseo's", { kind: "tool", name: "pick_model" }, "deny"],
    ["a file read outside its folders", { kind: "tool", name: "Read", detail: { type: "read", filePath: "Z:/other/dev.md" } }, "allow"],
    ["a search", { kind: "tool", name: "Grep", detail: { type: "search", query: "x" } }, "allow"],
    ["a web page", { kind: "tool", name: "WebFetch", detail: { type: "fetch", url: "https://example.com" } }, "allow"],
    ["a subagent of the provider's own", { kind: "tool", name: "Agent", detail: { type: "sub_agent" } }, "deny"],
    ["something unknown", { kind: "tool", name: "x", detail: { type: "unknown", input: null, output: null } }, "deny"],
    ["a question to the user", { kind: "question", name: "AskUserQuestion" }, undefined],
    ["a plan", { kind: "plan", name: "ExitPlanMode" }, undefined],
    ["a change of mode", { kind: "mode", name: "x" }, undefined],
    ["anything else", { kind: "other", name: "x" }, undefined],
    ["one file as a branch has it", shell("git show main:docs/결정_1.md"), "allow"],
    ["the same of an older commit", shell("git show HEAD~2:CLAUDE.md"), "allow"],
    ...[
      "git show main:a.md; rm b", "git show main:a.md > b", "git show main:a.md | tee b", "git show main:a.md && rm b", "git show main:$(rm b)", "git show main:`rm b`",
      "git show --output=b main:a.md", "git show main:a.md --output=b", "git show main:a.md\nrm b", "git show main:a.md\n", "git show main", "git -c x=y show main:a.md", "x; git show main:a.md",
    ].map((command): [string, object, string] => [JSON.stringify(command), shell(command), "deny"]),
  ];
  for (const [name, request, answer] of cases) {
    it(`${name}: ${answer ?? "the user answers"}`, async () => assert.equal(await start({ labels: root }).asks(request), answer));
  }
  it("a refusal says what to do instead, and answers that request of that chat", async () => {
    const chat = start({ labels: root });
    await chat.asks(edit);
    assert.deepEqual([chat.answers[0].id, chat.answers[0].requestId], ["a", "r"]);
    assert.match(chat.answers[0].response.message, /^Refused: .*Hand a unit out: `pick_model`/);
  });
});

describe("which chats are held", () => {
  const raised = { currentModeId: "bypassPermissions" };
  const held: [string, Record<string, unknown>, object?][] = [
    ["the chat that wrote the page", { metadata: { [WORK]: "stairs" } }],
    ["a new tab for the user, opened for the work", { labels: root }],
    ["the same with a parent", { labels: { ...root, "paseo.parent-agent-id": "p" } }],
  ];
  const free: [string, Record<string, unknown> | null, object?][] = [
    ["a unit", { labels: unit }],
    ["a unit without an origin", { labels: { "paseo.parent-agent-id": "p", [WORK]: "stairs" } }],
    ["a reviewer", { labels: { ...unit, "model-router.readOnly": "true" } }],
    ["a reader", { labels: { ...unit, "model-router.readOnly": "true", "model-router.reader": "true" } }],
    ["a queue worker", { labels: { ...root, "sq.run": "1" } }],
    ["a hidden helper", { labels: root }, { background: true }],
    ["a one-off", { labels: { ...root, [WORK]: "none" } }],
    ["a chat of no work, as a schedule opens", {}],
    ["a chat whose work is over", { labels: { ...root, [WORK]: "ended" } }],
    ["an archived chat", { labels: root, archivedAt: "2026-12-27" }],
    ["a chat Paseo has no record of", null],
    ["a chat on OpenCode", { labels: root }, { provider: "opencode" }],
  ];
  for (const [name, record, options] of held) {
    it(`${name} is`, async () => {
      assert.equal(await start(record, options).asks(edit), "deny");
      const chat = start({ ...record, ...raised }, options);
      await chat.turnEnds();
      assert.deepEqual(chat.modes, [["a", "default", "claude"]]);
    });
  }
  for (const [name, record, options] of free) {
    it(`${name} is not`, async () => {
      const asking = start(record, options);
      assert.deepEqual([await asking.asks(edit), await asking.asks(pick)], [undefined, undefined]);
      const chat = start(record && { ...record, ...raised }, options);
      await chat.turnEnds();
      assert.deepEqual([chat.modes, chat.logged()], [[], 0]);
    });
  }
  it("the page the chat wrote last counts before the work it was opened for", async () => {
    assert.equal(await start({ labels: root, metadata: { [WORK]: "ended" } }).asks(edit), undefined);
    assert.equal(await start({ labels: { ...root, [WORK]: "ended" }, metadata: { [WORK]: "stairs" } }).asks(edit), "deny");
  });
});

describe("the mode of a held chat", () => {
  for (const [provider, mode, asking] of [["claude", "bypassPermissions", "default"], ["claude", "acceptEdits", "default"], ["claude", "auto", "default"], ["antigravity", "full-access", "default"], ["codex", "full-access", "read-only"], ["codex", "auto-review", "read-only"]]) {
    it(`${provider}: ${mode} is raised, so requests are the user's until the turn ends; then it is ${asking}, once`, async () => {
      const chat = start({ labels: root, currentModeId: mode }, { provider });
      assert.equal(await chat.asks(edit), undefined);
      await chat.turnEnds();
      await chat.turnEnds();
      assert.deepEqual(chat.modes, [["a", asking, provider]]);
      assert.equal(await chat.asks(edit), "deny");
    });
  }
  it("plan mode asks as well, so it stays", async () => {
    for (const provider of ["claude", "antigravity"]) {
      const chat = start({ labels: root, currentModeId: "plan" }, { provider });
      await chat.turnEnds();
      assert.deepEqual([chat.modes, await chat.asks(edit)], [[], "deny"]);
    }
  });
  it("a change that is refused is made after the next turn", async () => {
    const chat = start({ labels: root, currentModeId: "full-access" }, { provider: "antigravity", broken: { mode: true } });
    await chat.turnEnds();
    assert.deepEqual([chat.modes, chat.logged()], [[], 1]);
    chat.broken.mode = false;
    await chat.turnEnds();
    assert.equal(chat.modes.length, 1);
  });
  it("when the page goes without `end` the chat is let go as it is: nothing is answered, no mode is changed", async () => {
    const chat = start({ labels: root });
    assert.equal(await chat.asks(edit), "deny");
    rmSync(path.join(pages, "stairs.md"));
    assert.equal(await chat.asks(edit), undefined);
    await chat.turnEnds();
    assert.deepEqual([chat.modes, chat.logged()], [[], 0]);
  });
});

describe("the mode of a chat that ended its work", () => {
  const model = "claude-opus-5-6";
  const file = path.join(pages, "stairs.md");
  const RAISED = [["a", "bypassPermissions", "claude"]];
  const will = (mode: string) => `The work "stairs" is over and its page is deleted. When this turn ends, this chat gets the mode of its profile, ${mode}.`;
  const stays = (why: string) => `The work "stairs" is over and its page is deleted. The mode of this chat stays as it is, until the user changes it in the composer: ${why}.`;

  for (const [provider, itsModel, asking, mode] of [["claude", model, "default", "bypassPermissions"], ["antigravity", "gemini-4-neon", "default", "full-access"], ["codex", "gpt-6.3-astra", "read-only", "full-access"]] as const) {
    it(`${provider}: it is its profile's, ${mode}, from the end of that turn, once`, async () => {
      const chat = start({ labels: root, model: itsModel, currentModeId: asking }, { provider });
      assert.deepEqual(await chat.ends(), { text: will(mode) });
      assert.deepEqual([chat.modes, await chat.asks(edit)], [[], undefined]);
      await chat.turnEnds();
      assert.deepEqual(chat.modes, [["a", mode, provider]]);
      // Put back into the asking mode by the user: theirs from here on.
      chat.live!.currentModeId = asking;
      await chat.turnEnds();
      assert.deepEqual([chat.modes.length, chat.logged()], [1, 0]);
    });
  }
  it("so it is for the chat that wrote the page, and for one that asked before the work", async () => {
    const chat = start({ model });
    rmSync(file);
    await chat.page({ action: "write", text: "계단" });
    await chat.turnEnds();
    assert.equal((await chat.ends()).text, will("bypassPermissions"));
    await chat.turnEnds();
    assert.deepEqual(chat.modes, RAISED);
  });
  it("after a reload of the plugin in between nothing is changed", async () => {
    const chat = start({ labels: root, model });
    await chat.ends();
    chat.reload();
    await chat.turnEnds();
    assert.deepEqual([chat.modes, chat.logged()], [[], 0]);
  });
  it("a page written again before the turn ended keeps the chat held, and ending without `end` later raises nothing", async () => {
    const chat = start({ labels: root, model });
    await chat.ends();
    await chat.page({ action: "write", text: "다시" });
    await chat.turnEnds();
    assert.deepEqual([chat.modes, await chat.asks(edit)], [[], "deny"]);
    rmSync(file);
    await chat.turnEnds();
    assert.deepEqual(chat.modes, []);
  });
  it("a chat that took up another work in the same turn is not raised, whether that one's page is there or not", async () => {
    for (const gone of [false, true]) {
      writeFileSync(file, "계단");
      const chat = start({ labels: root, model });
      await chat.ends();
      await chat.page({ work: "ramp", action: "write", text: "경사로" });
      if (gone) rmSync(path.join(pages, "ramp.md"));
      await chat.turnEnds();
      assert.deepEqual(chat.modes, []);
      rmSync(path.join(pages, "ramp.md"), { force: true });
    }
  });
  const meanwhile: [string, (chat: ReturnType<typeof start>) => void][] = [
    ["the page was written again", () => writeFileSync(file, "다시")],
    ["the user picked another mode", (chat) => void (chat.live!.currentModeId = "plan")],
    ["the chat went to a provider that is not held", (chat) => void Object.assign(chat.live!, { provider: "opencode", currentModeId: null })],
    ["the chat was archived", (chat) => void Object.assign(chat.live!, { archivedAt: "2026-12-28" })],
    ["the profile was deleted", (chat) => void (chat.world.profiles = [])],
  ];
  for (const [what, happens] of meanwhile) {
    it(`nothing is changed when ${what} before the turn ended, or while the daemon was being reached`, async () => {
      for (const late of [false, true]) {
        writeFileSync(file, "계단");
        const chat = start({ labels: root, model });
        assert.equal((await chat.ends()).text, will("bypassPermissions"));
        if (late) chat.world.whileConnecting = () => happens(chat);
        else happens(chat);
        await chat.turnEnds();
        assert.deepEqual(chat.modes, []);
        mock.restoreAll();
      }
    });
  }
  it("the profile's mode is the one it has when the turn ends", async () => {
    const chat = start({ labels: root, model });
    await chat.ends();
    chat.world.profiles = [{ ...PROFILES[0], modeId: "acceptEdits" }];
    await chat.turnEnds();
    assert.deepEqual(chat.modes, [["a", "acceptEdits", "claude"]]);
  });
  const kept: [string, Record<string, unknown>, object[], string][] = [
    ["a chat in another mode", { currentModeId: "plan" }, PROFILES, "it is not the one the hold sets"],
    ["no profile for the model", { model: "claude-fable-5-2" }, PROFILES, "the user has no profile for its provider and model"],
    ["no profile for the provider", {}, [{ ...PROFILES[0], provider: "codex" }], "the user has no profile for its provider and model"],
    ["profiles with two modes", {}, [...PROFILES, { ...PROFILES[0], modeId: "auto" }], "the user's profiles for its provider and model do not name one mode"],
    ["a profile that names a mode and one that names none", {}, [...PROFILES, { ...PROFILES[0], modeId: undefined }], "the user's profiles for its provider and model do not name one mode"],
    ["a profile that asks", {}, [{ ...PROFILES[0], modeId: "default" }], "it is the one of its profile"],
  ];
  for (const [name, record, profiles, why] of kept) {
    it(`${name}: it stays, and the answer says why`, async () => {
      const chat = start({ labels: root, model, ...record });
      chat.world.profiles = profiles;
      assert.deepEqual(await chat.ends(), { text: stays(why) });
      await chat.turnEnds();
      assert.deepEqual([chat.modes, chat.logged()], [[], 0]);
    });
  }
  it("two profiles that name the same mode are as good as one", async () => {
    const chat = start({ labels: root, model });
    chat.world.profiles = [...PROFILES, { ...PROFILES[0], id: "again" }];
    await chat.ends();
    await chat.turnEnds();
    assert.deepEqual(chat.modes, RAISED);
  });
  it("a chat that ends a work it is not held for keeps its mode, held for another or for none", async () => {
    for (const labels of [{ ...root, [WORK]: "ramp" }, { "model-router.origin": "root" }]) {
      writeFileSync(file, "계단");
      writeFileSync(path.join(pages, "ramp.md"), "경사로");
      const chat = start({ labels, model });
      assert.equal((await chat.ends()).text, stays("it was not held for this work"));
      rmSync(path.join(pages, "ramp.md"));
      await chat.turnEnds();
      assert.deepEqual(chat.modes, []);
    }
  });
  it("another chat held for the work keeps its mode", async () => {
    const [caller, other] = [start({ labels: root, model }), start({ labels: root, model }, { id: "b" })];
    await caller.ends();
    await other.turnEnds();
    assert.deepEqual(other.modes, []);
    await caller.turnEnds();
    assert.deepEqual(caller.modes, RAISED);
  });
  it("a page that is not deleted changes nothing, even when it goes by hand after that", async () => {
    const chat = start({ labels: root, model });
    const failed = await chat.page({ action: "end", revision: "x" });
    assert.match(failed.text, /^Not done: /);
    await chat.turnEnds();
    assert.equal(await chat.asks(edit), "deny");
    rmSync(file);
    await chat.turnEnds();
    assert.deepEqual(chat.modes, []);
  });
  it("what cannot be read once the page is deleted leaves the mode, and the answer does not say the work goes on", async () => {
    for (const broken of [{ record: true }, { config: true }]) {
      writeFileSync(file, "계단");
      const chat = start({ labels: root, model }, { broken });
      assert.deepEqual(await chat.ends(), { text: stays("what it should be could not be read") });
      assert.equal(chat.logged(), 1);
      Object.assign(chat.broken, { record: false, config: false });
      await chat.turnEnds();
      assert.deepEqual(chat.modes, []);
      mock.restoreAll();
    }
  });
  it("a change that fails is not made later", async () => {
    const chat = start({ labels: root, model }, { broken: { mode: true } });
    await chat.ends();
    await chat.turnEnds();
    assert.equal(chat.logged(), 1);
    chat.broken.mode = false;
    await chat.turnEnds();
    assert.deepEqual(chat.modes, []);
  });
});

describe("a chat that is moved off a quota at its floor", () => {
  const usage = (providerId: string, id: string, remainingPct: number) => ({ providerId, status: "available", fetchedAt: new Date().toISOString(), windows: [{ id, label: id, remainingPct }] });
  /** The target's provider and the mode the chat gets there. */
  const movedTo = async (labels: object, others: string[]) => {
    let turnAfter: any;
    const sent: any[] = [];
    const settings = { ...DEFAULT_ROUTER_SETTINGS, blockedProviders: [] };
    addChatMove({ addHook: (_: string, hook: any) => ((turnAfter = hook), () => {}), notifications: { send: async () => {} } } as any, { read: async () => settings } as any, async (input) => (sent.push(input), { status: "sent" }));
    const paseo = {
      config: { get: async () => ({ config: { agentProfiles: PROFILES.filter(({ provider }) => provider === "claude" || others.includes(provider)) } }) },
      providers: { listAvailable: async () => null, listUsage: async () => ({ providers: [usage("claude", "weekly", 1), usage("antigravity", "gemini-weekly", 80), usage("codex", "weekly", 80)] }) },
      agents: { ref: () => ({ refresh: async () => ({ agent: { status: "idle", provider: "claude", model: "claude-opus-5-6", currentModeId: "default", metadata: {}, labels } }) }) },
    };
    process.env.PASEO_BIN = "no-paseo-here";
    await turnAfter({ agent: { id: "a", provider: "claude", workspaceId: "w" }, outcome: { kind: "completed" } }, { paseo });
    return sent.map(({ profile }) => [profile.provider, profile.modeId]);
  };
  it("is held there from its first turn, on Codex too", async () => {
    assert.deepEqual(await movedTo(root, ["antigravity"]), [["antigravity", "default"]]);
    assert.deepEqual(await movedTo(root, ["codex"]), [["codex", "read-only"]]);
  });
  it("gets the profile's own mode when it is not held", async () => {
    assert.deepEqual(await movedTo({ "model-router.origin": "root" }, ["antigravity"]), [["antigravity", "full-access"]]);
    assert.deepEqual(await movedTo({ ...root, [WORK]: "ended" }, ["codex"]), [["codex", "full-access"]]);
  });
});

it("when anything fails the request is left to the user, with a line in the log", async () => {
  for (const [record, broken] of [[{ labels: root }, { record: true }], [{ labels: root }, { answer: true }], [{ labels: { ...root, [WORK]: "../x" } }, {}]] as const) {
    const chat = start(record, { broken });
    assert.equal(await chat.asks(edit), undefined);
    assert.equal(chat.logged(), 1);
  }
});
