// The hold on the orchestrator of a work, through its two hooks. Pages are read from a folder of the test's own.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { DEFAULT_ROUTER_SETTINGS } from "../../shared/policy.ts";
import { testOutside } from "../test-folder.ts";
import { endWorkPage, namedPage, projectId } from "../work/work-pages.ts";
import { addOrchestratorHold, endWork } from "./hold-orchestrator.ts";
import { addChatMove, createChatMove } from "./move-chat.ts";
import { createWorkPageTool } from "./work-page-tool.ts";

const { home } = testOutside();
/** Paseo's config file; the user's profiles are read from it. */
const saveProfiles = (agentProfiles: object[]) =>
  writeFileSync(path.join(home, "config.json"), JSON.stringify({ plugins: { "model-router": { path: home } }, daemon: { agentProfiles } }));
saveProfiles([]);
const pages = path.join(home, "plugin-data", "model-router", "work-pages");
beforeEach(() => {
  mkdirSync(pages, { recursive: true });
  writeFileSync(path.join(pages, "stairs.md"), "계단");
  saveProfiles(PROFILES);
});
afterEach(() => {
  mock.restoreAll();
  rmSync(pages, { recursive: true, force: true });
});

const CATEGORY = "model-router.category";
const root = { "model-router.origin": "root" };
const unit = { "model-router.origin": "delegated" };
const delegated = { ...unit, [CATEGORY]: "orche" };
const reviewer = { ...delegated, "model-router.readOnly": "true" };
const edit = { kind: "tool", name: "Write", detail: { type: "write", filePath: "a.md" } };
const pick = { kind: "tool", name: "pick_model", mcp: { server: "paseo", tool: "pick_model" } };
const shell = (command: string) => ({ kind: "tool", name: "Bash", detail: { type: "shell", command } });
/** What is asked of Paseo while it does not work. */
interface Broken { record?: boolean; answer?: boolean; mode?: boolean }

const PROFILES = [
  { id: "opus", name: "Opus", provider: "claude", model: "claude-opus-5-6", modeId: "bypassPermissions" },
  { id: "neon", name: "Neon", provider: "antigravity", model: "gemini-4-neon", modeId: "full-access" },
  { id: "astra", name: "Astra", provider: "codex", model: "gpt-6.3-astra", modeId: "full-access" },
];

let turns = 0;
function start(record: Record<string, unknown> | null, { provider = "claude", background = false, broken = {} as Broken, id = "a" } = {}) {
  const logged = mock.method(console, "error", () => {}).mock;
  const hooks: Record<string, any> = {};
  const answers: any[] = [];
  const modes: string[][] = [];
  const live = record && { workspaceId: "stairs", provider, currentModeId: "default", labels: {}, metadata: {}, ...record };
  const agent = { id, provider, background, workspaceId: "stairs" };
  /**
   * What happens meanwhile: before the change is planned, while the daemon is being reached, while it is asked for the
   * record and has not looked yet, and once its answer is on the way.
   */
  const world: Partial<Record<"planning" | "connecting" | "asking" | "answered", () => unknown>> = {};
  let connected = false;
  const paseo = { agents: { ref: (id: string) => ({
    refresh: async () => {
      if (broken.record) throw new Error("no record");
      await (connected ? world.asking : world.planning)?.();
      const agent = live && structuredClone(live);
      if (connected) await world.answered?.();
      return agent && { agent };
    },
    respondToPermission: async (answer: any) => {
      if (broken.answer) throw new Error("already answered");
      answers.push({ id, ...answer });
    },
  }) } };
  const connect = async (_client: string, use: (daemon: any) => Promise<unknown>) => {
    await world.connecting?.();
    connected = true;
    try {
      return await use({ setAgentMode: async (id: string, mode: string, { expectedProvider }: { expectedProvider: string }) => {
        if (broken.mode) throw new Error("Finish or stop the current turn");
        modes.push([id, mode, expectedProvider]);
        if (live) live.currentModeId = mode;
      } });
    } finally {
      connected = false;
    }
  };
  const load = () => addOrchestratorHold({ addHook: (name: string, hook: any) => ((hooks[name] = hook), () => {}) } as any, connect as any);
  let stop = load();
  /** Paseo's ID of the turn that runs, null when it gives none; undefined = no turn runs. */
  let turn: string | null | undefined;
  const happens = async (name: string, event: object = {}) => hooks[name]?.({ agent, ...event }, { paseo });
  const begins = async (id: string | null = `turn ${++turns}`) => {
    turn = id;
    await happens("agent.turn.before", { turnId: turn });
    return turn;
  };
  /** The tool is called in the turn that runs, or in a new one. */
  const page = async (input: object) => {
    if (turn === undefined) await begins();
    return callTool(input);
  };
  const callTool = async (input: object) => createWorkPageTool().execute(input, { agent, paseo } as any) as Promise<{ text: string; isError?: boolean }>;
  /** Undefined when there is no page. */
  const revision = async () => /^Revision (\w+)/.exec((await page({ action: "read" })).text)?.[1];
  return {
    agent,
    paseo,
    broken,
    world,
    page,
    callTool,
    begins,
    closes: () => happens("agent.close.after"),
    /** The chat ends a work, with the revision its page has. */
    ends: async () => page({ action: "end", revision: await revision() }),
    revision,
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
    /** The turn that runs, or the one named. */
    turnEnds: async (turnId = turn) => {
      if (turnId === turn) turn = undefined;
      await happens("agent.turn.after", { turnId: turnId ?? null, outcome: { kind: "completed" } });
    },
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
    ["a file read outside its folders", { kind: "tool", name: "Read", detail: { type: "read", filePath: "/other/dev.md" } }, "allow"],
    ["a search", { kind: "tool", name: "Grep", detail: { type: "search", query: "x" } }, "allow"],
    ["a web page", { kind: "tool", name: "WebFetch", detail: { type: "fetch", url: "https://example.com" } }, "allow"],
    ["a subagent of the provider's own", { kind: "tool", name: "Agent", detail: { type: "sub_agent" } }, "deny"],
    ["something unknown", { kind: "tool", name: "x", detail: { type: "unknown", input: null, output: null } }, "deny"],
    ["a question to the user", { kind: "question", name: "AskUserQuestion" }, undefined],
    ["a plan", { kind: "plan", name: "ExitPlanMode" }, undefined],
    ["a change of mode", { kind: "mode", name: "x" }, undefined],
    ["anything else", { kind: "other", name: "x" }, undefined],
    ["a command that only reads", shell("git show main:docs/결정_1.md"), "deny"],
    ["a script in a page of Paseo's browser", { ...pick, mcp: { server: "paseo", tool: "browser_evaluate" } }, "deny"],
    ["a click in it", { ...pick, mcp: { server: "paseo", tool: "browser_click" } }, "allow"],
    ["a card read in Atom", { ...pick, mcp: { server: "atom", tool: "get_card" } }, "allow"],
    ["a search there", { ...pick, mcp: { server: "atom", tool: "search_cards" } }, "allow"],
    ["the list of cards due for a check", { ...pick, mcp: { server: "atom", tool: "list_cards_to_check" } }, "allow"],
    ["a card written there", { ...pick, mcp: { server: "atom", tool: "create_card" } }, "deny"],
    ["several changes there at once", { ...pick, mcp: { server: "atom", tool: "batch_op" } }, "deny"],
    ["a card marked as checked", { ...pick, mcp: { server: "atom", tool: "check_card" } }, "deny"],
    ["a move asked for there", { ...pick, mcp: { server: "atom", tool: "request_node_move" } }, "deny"],
    ["cards sent out to be judged", { ...pick, mcp: { server: "atom", tool: "evaluate_cards" } }, "deny"],
    ["a tool Atom gets later", { ...pick, mcp: { server: "atom", tool: "x" } }, "deny"],
    ["a tool of another server with the name of one of Atom's", { ...pick, mcp: { server: "unity-mcp", tool: "get_card" } }, "deny"],
    ["a file read by the plugin's own tool", { ...pick, mcp: { server: "paseo", tool: "read_file" } }, "allow"],
  ];
  for (const [name, request, answer] of cases) {
    it(`${name}: ${answer ?? "the user answers"}`, async () => assert.equal(await start({ labels: root }).asks(request), answer));
  }
  it("a refusal says what to do instead, and answers that request of that chat", async () => {
    const chat = start({ labels: root });
    await chat.asks(edit);
    assert.deepEqual([chat.answers[0].id, chat.answers[0].requestId], ["a", "r"]);
    assert.match(chat.answers[0].response.message, /^Refused: .*Delegate if you can, otherwise report back/);
  });
});

describe("which chats are held", () => {
  const raised = { currentModeId: "bypassPermissions" };
  const held: [string, Record<string, unknown>, object?][] = [
    ["a chat with the default category", {}],
    ["a delegated orchestrator", { labels: delegated }],
    ["a read-only orchestrator", { labels: reviewer }],
    ["a helper orchestrator", { labels: delegated }, { background: true }],
    ["a new tab for the user, opened for the work", { labels: root }],
    ["the same with a parent", { labels: { ...root, "paseo.parent-agent-id": "p" } }],
  ];
  const free: [string, Record<string, unknown> | null, object?][] = [
    ["a unit", { labels: unit }],
    ["a unit without an origin", { labels: { "paseo.parent-agent-id": "p" } }],
    ["a reviewer", { labels: { ...unit, "model-router.readOnly": "true" } }],
    ["a reader", { labels: { ...unit, "model-router.readOnly": "true", "model-router.reader": "true" } }],
    ["a queue worker", { labels: { ...root, "sq.run": "1" } }],
    ["a queue orchestrator", { labels: { ...delegated, "sq.run": "1" } }],
    ["a hidden helper", { labels: root }, { background: true }],
    ["a dev chat", { metadata: { [CATEGORY]: "dev" } }],
    ["a workspace with no page", { workspaceId: "other" }],
    ["a chat without a workspace", { workspaceId: undefined }],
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
  it("the live category takes precedence over labels", async () => {
    assert.equal(await start({ labels: delegated, metadata: { [CATEGORY]: "art" } }).asks(edit), undefined);
    assert.equal(await start({ labels: unit, metadata: { [CATEGORY]: "orche" } }).asks(edit), "deny");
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
  it("a hold never grants a read-only session delegation permission", async () => {
    const create = { ...pick, mcp: { server: "paseo", tool: "create_agent" } };
    for (const provider of ["claude", "antigravity"]) {
      assert.equal(await start({ labels: root, currentModeId: "plan" }, { provider }).asks(create), undefined);
    }
    assert.equal(await start({ labels: reviewer }).asks(create), undefined);
  });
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
  for (const time of ["planning", "connecting", "asking", "answered"] as const) {
    it(`a chat whose page is deleted before its mode is lowered is not lowered (${time})`, async () => {
      const chat = start({ labels: root, currentModeId: "bypassPermissions" });
      chat.world[time] = () => rmSync(path.join(pages, "stairs.md"));
      await chat.turnEnds();
      assert.deepEqual([chat.modes, chat.logged()], [[], 0]);
    });
  }
  it("a mode the user picks before it is lowered counts, if it asks", async () => {
    const chat = start({ labels: root, currentModeId: "bypassPermissions" });
    chat.world.connecting = () => void (chat.live!.currentModeId = "plan");
    await chat.turnEnds();
    assert.deepEqual(chat.modes, []);
  });
  it("it is lowered also while Paseo's config, and with it the profiles, cannot be read", async () => {
    writeFileSync(path.join(home, "config.json"), "{");
    const chat = start({ labels: root, currentModeId: "bypassPermissions" });
    await chat.turnEnds();
    assert.deepEqual(chat.modes, [["a", "default", "claude"]]);
  });
  it("the daemon is reached only for a chat whose mode is to change", async () => {
    let reached = 0;
    for (const record of [{ labels: root }, { labels: unit, currentModeId: "auto" }, { workspaceId: "ended" }]) {
      const chat = start(record);
      chat.world.connecting = () => void reached++;
      await chat.turnEnds();
    }
    assert.equal(reached, 0);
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
  const ANSWER = "Workspace page deleted. Only this chat may return to its profile mode at turn end. Read-only sessions keep their restrictions.";

  for (const [provider, itsModel, asking, mode] of [["claude", model, "default", "bypassPermissions"], ["antigravity", "gemini-4-neon", "default", "full-access"], ["codex", "gpt-6.3-astra", "read-only", "full-access"]] as const) {
    it(`${provider}: it is its profile's, ${mode}, from the end of that turn, once`, async () => {
      const chat = start({ labels: root, model: itsModel, currentModeId: asking }, { provider });
      assert.deepEqual(await chat.ends(), { text: ANSWER });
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
    await chat.ends();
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
  // `answered` = after the daemon has looked at the record: what changes on the record then cannot be seen, what is read here can.
  const meanwhile: [string, readonly ("planning" | "connecting" | "asking" | "answered")[], (chat: ReturnType<typeof start>) => void][] = [
    ["the page is written again", ["planning", "connecting", "asking", "answered"], () => writeFileSync(file, "다시")],
    ["the profile is deleted", ["planning", "connecting", "asking", "answered"], () => saveProfiles([])],
    ["the user picks another mode", ["planning", "connecting", "asking"], (chat) => void (chat.live!.currentModeId = "plan")],
    ["the user picks a model without a profile", ["planning", "connecting", "asking"], (chat) => void Object.assign(chat.live!, { model: "claude-fable-5-2" })],
    ["the chat goes to a provider that is not held", ["planning", "connecting", "asking"], (chat) => void Object.assign(chat.live!, { provider: "opencode", currentModeId: null })],
    ["the workspace changes", ["planning", "connecting", "asking"], (chat) => void (chat.live!.workspaceId = "ramp")],
    ["the category changes", ["planning", "connecting", "asking"], (chat) => void (chat.live!.metadata = { [CATEGORY]: "dev" })],
    ["the chat becomes read-only", ["planning", "connecting", "asking"], (chat) => void (chat.live!.labels = reviewer)],
    ["the chat is archived", ["planning", "connecting", "asking"], (chat) => void Object.assign(chat.live!, { archivedAt: "2026-12-28" })],
  ];
  for (const [what, times, happens] of meanwhile) {
    for (const time of times) {
      it(`it is not changed when ${what} (${time})`, async () => {
        const chat = start({ labels: root, model });
        await chat.ends();
        chat.world[time] = () => happens(chat);
        await chat.turnEnds();
        assert.deepEqual(chat.modes, []);
      });
    }
  }
  it("a profile that gets another mode, or a chat that gets another model, at the last moment gives the mode of then", async () => {
    saveProfiles([...PROFILES, { id: "fable", name: "Fable", provider: "claude", model: "claude-fable-5-2", modeId: "auto" }]);
    const other = start({ labels: root, model });
    await other.ends();
    other.world.asking = () => Object.assign(other.live!, { model: "claude-fable-5-2" });
    await other.turnEnds();
    assert.deepEqual(other.modes, [["a", "auto", "claude"]]);
    writeFileSync(file, "계단");
    const chat = start({ labels: root, model });
    await chat.ends();
    chat.world.answered = () => saveProfiles([{ ...PROFILES[0], modeId: "acceptEdits" }]);
    await chat.turnEnds();
    assert.deepEqual(chat.modes, [["a", "acceptEdits", "claude"]]);
  });
  it("the end of an earlier turn that comes late neither uses nor drops the note of the one that runs", async () => {
    const chat = start({ labels: root, model });
    const earlier = (await chat.begins()) ?? undefined;
    await chat.begins();
    await chat.ends();
    await chat.turnEnds(earlier);
    assert.deepEqual(chat.modes, []);
    await chat.turnEnds();
    assert.deepEqual(chat.modes, RAISED);
  });
  it("ending as a read-only orchestrator never authorizes a raise, even if the label later disappears", async () => {
    const chat = start({ labels: reviewer, model });
    assert.equal((await chat.ends()).text, ANSWER);
    assert.equal(existsSync(file), false);
    chat.live!.labels = delegated;
    await chat.turnEnds();
    assert.deepEqual(chat.modes, []);
  });
  it("the profile's mode is the one it has when the turn ends", async () => {
    const chat = start({ labels: root, model });
    await chat.ends();
    saveProfiles([{ ...PROFILES[0], modeId: "acceptEdits" }]);
    await chat.turnEnds();
    assert.deepEqual(chat.modes, [["a", "acceptEdits", "claude"]]);
  });
  const kept: [string, Record<string, unknown>, object[]][] = [
    ["a chat in another mode", { currentModeId: "plan" }, PROFILES],
    ["no profile for the model", { model: "claude-fable-5-2" }, PROFILES],
    ["no profile for the provider", {}, [{ ...PROFILES[0], provider: "codex" }]],
    ["profiles with two modes", {}, [...PROFILES, { ...PROFILES[0], modeId: "auto" }]],
    ["a profile that names a mode and one that names none", {}, [...PROFILES, { ...PROFILES[0], modeId: undefined }]],
    ["a profile that asks", {}, [{ ...PROFILES[0], modeId: "default" }]],
  ];
  for (const [name, record, profiles] of kept) {
    it(`${name}: it stays`, async () => {
      const chat = start({ labels: root, model, ...record });
      saveProfiles(profiles);
      assert.deepEqual(await chat.ends(), { text: ANSWER });
      await chat.turnEnds();
      assert.deepEqual([chat.modes, chat.logged()], [[], 0]);
    });
  }
  it("two profiles that name the same mode are as good as one", async () => {
    const chat = start({ labels: root, model });
    saveProfiles([...PROFILES, { ...PROFILES[0], id: "again" }]);
    await chat.ends();
    await chat.turnEnds();
    assert.deepEqual(chat.modes, RAISED);
  });
  it("a category change alone never restores a profile mode", async () => {
    const chat = start({ labels: delegated, model });
    chat.live!.metadata = { [CATEGORY]: "dev" };
    await chat.turnEnds();
    assert.deepEqual(chat.modes, []);
    assert.equal(await chat.asks(edit), undefined);
  });
  it("a delegated orchestrator may end a shared page and restore its own mode", async () => {
    const chat = start({ labels: delegated, model });
    await chat.ends();
    await chat.turnEnds();
    assert.deepEqual(chat.modes, RAISED);
  });
  it("a chat that ends its work in a raised mode and is put into the asking one by hand before the turn ends stays there", async () => {
    const chat = start({ labels: root, model, currentModeId: "bypassPermissions" });
    await chat.ends();
    chat.live!.currentModeId = "default";
    await chat.turnEnds();
    assert.deepEqual(chat.modes, []);
  });
  it("a turn without an ID uses no note: not one made in it, nor one of a turn that has an ID", async () => {
    for (const id of [null, "with an ID"]) {
      writeFileSync(file, "계단");
      const chat = start({ labels: root, model });
      await chat.begins(id);
      await chat.ends();
      await chat.turnEnds(null);
      assert.deepEqual(chat.modes, [], String(id));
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
  it("when the record or the profiles cannot be read nothing is changed, then or later", async () => {
    for (const unreadable of ["record", "profiles"]) {
      writeFileSync(file, "계단");
      saveProfiles(PROFILES);
      const chat = start({ labels: root, model });
      await chat.ends();
      if (unreadable === "record") chat.broken.record = true;
      else chat.world.answered = () => writeFileSync(path.join(home, "config.json"), "{");
      await chat.turnEnds();
      assert.deepEqual([chat.modes, chat.logged()], [[], 1], unreadable);
      chat.broken.record = false;
      delete chat.world.answered;
      saveProfiles(PROFILES);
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

/**
 * What can come between: each event is let happen at each read of the record by `endWork`, just before and just after the
 * deletion, and once it is done, with that wait then answered or failing. A read of the record that is added to the code is
 * tried too; a wait for anything else is not seen here. A chat is raised only on a note: an end whose record was read and
 * whose page was deleted, both while its turn ran.
 */
describe("what happens while a chat ends its work", () => {
  type Chat = ReturnType<typeof start>;
  /** noted = there is a note on the turn that runs; isOver = the turn in which the chat called `end` runs no more. */
  interface Seen { noted: boolean; isOver: boolean; late?: Promise<void> }
  const file = path.join(pages, "stairs.md");
  const writes = async (chat: Chat) => void (await chat.callTool({ action: "write", text: "다시", revision: await chat.revision() }));
  const LATE = "the turn ends, and its hook gets the record only when the end is done";
  const events: Record<string, (chat: Chat, seen: Seen) => unknown> = {
    "nothing else": () => {},
    "the turn ends": (chat, seen) => ((seen.isOver = true), chat.turnEnds()),
    [LATE]: (chat, seen) => void ((seen.isOver = true), (seen.late = chat.turnEnds())),
    "the next turn begins": (chat, seen) => (Object.assign(seen, { noted: false, isOver: true }), chat.begins()),
    "the chat is closed": (chat, seen) => (Object.assign(seen, { noted: false, isOver: true }), chat.closes()),
    "it ends the work a second time": async (chat, seen) => void (seen.noted = !(await chat.ends()).isError || seen.noted),
    "it writes the page again": (chat) => writes(chat),
    "it writes the page again and another chat deletes that": async (chat) => (await writes(chat), rmSync(file)),
  };
  /** Lets the event happen at this wait, or once the end is done when there are fewer. Answers whether there was such a wait. */
  async function endsWhile(event: (chat: Chat, seen: Seen) => unknown, at: number, fails: boolean, isLate: boolean): Promise<boolean> {
    writeFileSync(file, "계단");
    const chat = start({ labels: root, model: "claude-opus-5-6" });
    await chat.begins();
    const revision = await chat.revision();
    const seen: Seen = { noted: false, isOver: false };
    let [waits, isInEvent] = [0, false];
    let done = () => {};
    const isDone = new Promise<void>((resolve) => (done = resolve));
    const wait = async () => {
      if (waits++ !== at) return;
      isInEvent = true;
      await event(chat, seen);
      isInEvent = false;
      if (!fails) return;
      throw new Error("failed");
    };
    // A record that the event itself asks for is no wait of this end.
    chat.world.planning = () => (isInEvent ? isLate && isDone : wait());
    const isDeleted = await endWork(chat.agent as any, chat.paseo as any, async ({ page }) => {
      await wait();
      await endWorkPage(page, revision);
      await wait();
      return page;
    }).then(() => true, () => false);
    delete chat.world.planning;
    if (isDeleted && !seen.isOver) seen.noted = true;
    const isReached = waits > at;
    if (!isReached) await event(chat, seen);
    done();
    await seen.late;
    await chat.turnEnds();

    const isRaised = seen.noted && !existsSync(file);
    const where = isReached ? `at wait ${at + 1}` : "once it is done";
    assert.deepEqual([chat.modes, chat.logged()], [isRaised ? [["a", "bypassPermissions", "claude"]] : [], 0], where);
    // Whatever was noted is gone with the turn.
    Object.assign(chat.live!, { currentModeId: "default", metadata: {} });
    rmSync(file, { force: true });
    await chat.begins();
    await chat.turnEnds();
    assert.equal(chat.modes.length, isRaised ? 1 : 0, `${where}, a turn later`);
    mock.restoreAll();
    return isReached;
  }
  for (const [name, event] of Object.entries(events)) {
    for (const fails of [false, true]) {
      it(`${name}${fails ? ", and what it waited for fails" : ""}`, async () => {
        let at = 0;
        while (await endsWhile(event, at, fails, name === LATE)) at++;
        assert.equal(at, 3, "the record, before the deletion and after it");
      });
    }
  }
});

it("an end that is refused for the user's rows leaves the page, the hold and the mode as they are", async () => {
  const file = path.join(pages, "stairs.md");
  const text = "```premise\ngoal frame | mean | 1 ms\n```";
  writeFileSync(file, text);
  const chat = start({ labels: root, model: "claude-opus-5-6" });
  const { isError, text: says } = await chat.ends();
  assert.equal(isError, true);
  assert.match(says, /nothing was deleted.*goal frame/);
  assert.equal(await chat.asks(edit), "deny");
  assert.equal(readFileSync(file, "utf8"), text);
  // Gone by another hand in the same turn: had the refused end been noted, the chat would be raised now.
  rmSync(file);
  await chat.turnEnds();
  assert.deepEqual([chat.modes, chat.live?.currentModeId], [[], "default"]);
});

describe("the page of a named work", () => {
  const model = "claude-opus-5-6";
  const WORK = "work/stairs-plan";
  const labelled = { ...root, "model-router.work": WORK };
  /** In a folder of this repository. The page of the workspace is there, that of the work is not yet. */
  const startIn = (record: Record<string, unknown>) => {
    const chat = start({ model, ...record });
    Object.assign(chat.agent, { cwd: import.meta.dirname });
    return chat;
  };
  const open = async () => {
    const page = path.join(pages, `${namedPage(await projectId(import.meta.dirname), WORK)}.md`);
    writeFileSync(page, "overview");
    return page;
  };
  const endNamed = async (chat: ReturnType<typeof start>) => {
    const given = /^Revision (\w+)/.exec((await chat.page({ action: "read", work: WORK })).text)?.[1];
    return chat.page({ action: "end", work: WORK, revision: given });
  };

  it("holds a chat with its label, instead of the workspace's page, and lets it go at the end, named or not", async () => {
    assert.equal(await startIn({ labels: labelled }).asks(edit), undefined);
    for (const isNamed of [false, true]) {
      const page = await open();
      const chat = startIn({ labels: labelled });
      assert.equal(await chat.asks(edit), "deny");
      const { text } = await (isNamed ? endNamed(chat) : chat.ends());
      assert.match(text, /return to its profile mode/);
      assert.deepEqual([existsSync(page), existsSync(path.join(pages, "stairs.md"))], [false, true]);
      await chat.turnEnds();
      assert.deepEqual(chat.modes, [["a", "bypassPermissions", "claude"]]);
    }
  });
  it("written or ended from another chat it does not touch that chat's hold", async () => {
    const held = startIn({ labels: root });
    assert.match((await held.page({ action: "write", work: WORK, text: "overview" })).text, /does not hold this chat/);
    assert.deepEqual(await endNamed(held), { text: "Page deleted." });
    await held.turnEnds();
    assert.deepEqual([held.modes, await held.asks(edit)], [[], "deny"]);

    rmSync(path.join(pages, "stairs.md"));
    for (const currentModeId of ["default", "bypassPermissions"]) {
      const free = startIn({ labels: root, currentModeId });
      await free.page({ action: "write", work: WORK, text: "overview" });
      await free.turnEnds();
      assert.deepEqual([free.modes, await free.asks(edit)], [[], undefined]);
      await endNamed(free);
      await free.turnEnds();
      assert.deepEqual(free.modes, []);
    }
  });
  it("the queue's orchestrator writes and ends it, and its mode is never changed", async () => {
    for (const currentModeId of ["default", "auto"]) {
      const chat = startIn({ labels: { ...labelled, [CATEGORY]: "orche", "sq.run": "1" }, currentModeId });
      assert.match((await chat.page({ action: "write", text: "overview" })).text, /does not hold this chat/);
      await chat.turnEnds();
      assert.deepEqual([chat.modes, await chat.asks(edit)], [[], undefined]);
      assert.deepEqual(await chat.ends(), { text: "Page deleted." });
      await chat.turnEnds();
      assert.deepEqual([chat.modes, chat.logged()], [[], 0]);
    }
  });
});

describe("a chat that is moved off a quota at its floor", () => {
  const usage = (providerId: string, id: string, remainingPct: number) => ({ providerId, status: "available", fetchedAt: new Date().toISOString(), windows: [{ id, label: id, remainingPct }] });
  /** The target's provider and the mode the chat gets there. */
  const movedTo = async (labels: object, others: string[]) => {
    let turnAfter: any;
    const sent: any[] = [];
    const settings = { ...DEFAULT_ROUTER_SETTINGS, blockedProviders: [] };
    const server = { addHook: (_: string, hook: any) => ((turnAfter = hook), () => {}), notifications: { send: async () => {} } } as any;
    addChatMove(server, createChatMove(server, { read: async () => settings } as any, async (input) => (sent.push(input), { status: "sent" })));
    const paseo = {
      config: { get: async () => ({ config: { agentProfiles: PROFILES.filter(({ provider }) => provider === "claude" || others.includes(provider)) } }) },
      providers: { listAvailable: async () => null, listUsage: async () => ({ providers: [usage("claude", "weekly", 1), usage("antigravity", "gemini-weekly", 80), usage("codex", "weekly", 80)] }) },
      agents: { ref: () => ({ refresh: async () => ({ agent: { workspaceId: "stairs", status: "idle", provider: "claude", model: "claude-opus-5-6", currentModeId: "default", metadata: {}, labels } }) }) },
    };
    await turnAfter({ agent: { id: "a", provider: "claude", workspaceId: "stairs" }, outcome: { kind: "completed" } }, { paseo });
    return sent.map(({ profile }) => [profile.provider, profile.modeId]);
  };
  it("is held there from its first turn, on Codex too", async () => {
    assert.deepEqual(await movedTo(root, ["antigravity"]), [["antigravity", "default"]]);
    assert.deepEqual(await movedTo(root, ["codex"]), [["codex", "read-only"]]);
  });
  it("gets the profile's own mode when it is not held", async () => {
    assert.deepEqual(await movedTo({ ...root, [CATEGORY]: "dev" }, ["antigravity"]), [["antigravity", "full-access"]]);
    rmSync(path.join(pages, "stairs.md"));
    assert.deepEqual(await movedTo(root, ["codex"]), [["codex", "full-access"]]);
  });
});

it("when anything fails the request is left to the user, with a line in the log", async () => {
  for (const [record, broken] of [[{ labels: root }, { record: true }], [{ labels: root }, { answer: true }], [{ workspaceId: "../x" }, {}]] as const) {
    const chat = start(record, { broken });
    assert.equal(await chat.asks(edit), undefined);
    assert.equal(chat.logged(), 1);
  }
});
