// The hold on the orchestrator of a work, through its two hooks. Pages are read from a folder of the test's own.

import assert from "node:assert/strict";
import fs, { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { testFolder } from "../test-folder.ts";

const home = testFolder();
process.env.PASEO_HOME = home;
/** Paseo's config file; the user's profiles are read from it. */
const saveProfiles = (agentProfiles: object[]) =>
  writeFileSync(path.join(home, "config.json"), JSON.stringify({ plugins: { "model-router": { path: home } }, daemon: { agentProfiles } }));
saveProfiles([]);
const { addOrchestratorHold, endWork } = await import("./hold-orchestrator.ts");
const { endWorkPage } = await import("../work/work-pages.ts");
const { addChatMove } = await import("./move-chat.ts");
const { createWorkPageTool } = await import("./work-page-tool.ts");
const { DEFAULT_ROUTER_SETTINGS } = await import("../../shared/policy.ts");
const pages = path.join(home, "work-pages");
beforeEach(() => {
  mkdirSync(pages, { recursive: true });
  writeFileSync(path.join(pages, "stairs.md"), "계단");
  saveProfiles(PROFILES);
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
interface Broken { record?: boolean; answer?: boolean; mode?: boolean; metadata?: boolean }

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
  const live = record && { provider, currentModeId: "default", labels: {}, metadata: {}, ...record };
  const agent = { id, provider, background };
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
    setMetadata: async (patch: object) => {
      if (broken.metadata) throw new Error("no metadata");
      if (live) Object.assign(live.metadata, patch);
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
  const callTool = async (input: object) => createWorkPageTool().execute({ work: "stairs", ...input }, { agent, paseo } as any) as Promise<{ text: string; isError?: boolean }>;
  /** Undefined when there is no page. */
  const revision = async (work = "stairs") => /^Revision (\w+)/.exec((await page({ work, action: "read" })).text)?.[1];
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
    ends: async (work = "stairs") => page({ work, action: "end", revision: await revision(work) }),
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
    const chat = start({ labels: root, currentModeId: "bypassPermissions" });
    writeFileSync(path.join(home, "config.json"), "{");
    // The page is then looked for where the plugin usually is. That is the live folder, so the test's own answers for it.
    const { statSync } = fs;
    const asked = new Set<string>();
    mock.method(fs, "statSync", (page: string, options: object) => {
      asked.add(page);
      return statSync(path.join(pages, path.basename(page)), options);
    });
    syncBuiltinESMExports();
    try {
      await chat.turnEnds();
    } finally {
      mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.deepEqual([chat.modes, [...asked]], [[["a", "default", "claude"]], ["Z:\\Work\\Project\\paseo-model-router\\work-pages\\stairs.md"]]);
  });
  it("the daemon is reached only for a chat whose mode is to change", async () => {
    let reached = 0;
    for (const record of [{ labels: root }, { labels: unit, currentModeId: "auto" }, { labels: { ...root, [WORK]: "ended" } }]) {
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
  const ANSWER = 'The work "stairs" is over and its page is deleted. If this chat was held for it, the plugin tries to give it the mode of its profile when this turn ends; should it still ask after that, the user raises the mode in the composer.';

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
    ["the chat takes up another work", ["planning", "connecting", "asking"], (chat) => void Object.assign(chat.live!, { metadata: { [WORK]: "ramp" } })],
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
  it("of two works ended in one turn the one it is held for counts, whichever is ended last", async () => {
    for (const order of [["stairs", "ramp"], ["ramp", "stairs"]]) {
      writeFileSync(file, "계단");
      writeFileSync(path.join(pages, "ramp.md"), "경사로");
      const chat = start({ labels: root, model });
      await chat.begins();
      for (const work of order) await chat.ends(work);
      await chat.turnEnds();
      assert.deepEqual(chat.modes, RAISED);
    }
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
  it("a chat that ends a work it is not held for keeps its mode, held for another or for none", async () => {
    for (const labels of [{ ...root, [WORK]: "ramp" }, { "model-router.origin": "root" }]) {
      writeFileSync(file, "계단");
      writeFileSync(path.join(pages, "ramp.md"), "경사로");
      const chat = start({ labels, model });
      assert.equal((await chat.ends()).text, ANSWER);
      rmSync(path.join(pages, "ramp.md"));
      await chat.turnEnds();
      assert.deepEqual(chat.modes, []);
    }
  });
  it("nor does the end of a work count that it is held for only afterwards, once another chat deletes that page", async () => {
    writeFileSync(path.join(pages, "ramp.md"), "경사로");
    const chat = start({ labels: root, model });
    await chat.ends("ramp");
    await chat.page({ work: "ramp", action: "write", text: "다시" });
    rmSync(path.join(pages, "ramp.md"));
    await chat.turnEnds();
    assert.deepEqual(chat.modes, []);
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
  const page = (work: string) => path.join(pages, `${work}.md`);
  const writes = async (chat: Chat, work: string) => void (await chat.callTool({ work, action: "write", text: "다시", revision: await chat.revision(work) }));
  const LATE = "the turn ends, and its hook gets the record only when the end is done";
  const events: Record<string, (chat: Chat, seen: Seen) => unknown> = {
    "nothing else": () => {},
    "the turn ends": (chat, seen) => ((seen.isOver = true), chat.turnEnds()),
    [LATE]: (chat, seen) => void ((seen.isOver = true), (seen.late = chat.turnEnds())),
    "the next turn begins": (chat, seen) => (Object.assign(seen, { noted: false, isOver: true }), chat.begins()),
    "the chat is closed": (chat, seen) => (Object.assign(seen, { noted: false, isOver: true }), chat.closes()),
    "it ends the work a second time": async (chat, seen) => void (seen.noted = !(await chat.ends()).isError || seen.noted),
    "it ends another work": (chat) => chat.ends("ramp"),
    "it writes the page again": (chat) => writes(chat, "stairs"),
    "it writes the page again and another chat deletes that": async (chat) => (await writes(chat, "stairs"), rmSync(page("stairs"))),
    "it writes the page of another work": (chat) => writes(chat, "ramp"),
    "it writes the page of another work and another chat deletes that": async (chat) => (await writes(chat, "ramp"), rmSync(page("ramp"))),
    "it writes the page of another work and is not noted as its orchestrator": async (chat) => {
      chat.broken.metadata = true;
      await writes(chat, "ramp");
    },
  };
  /** Lets the event happen at this wait, or once the end is done when there are fewer. Answers whether there was such a wait. */
  async function endsWhile(event: (chat: Chat, seen: Seen) => unknown, at: number, fails: boolean, isLate: boolean): Promise<boolean> {
    for (const work of ["stairs", "ramp"]) writeFileSync(page(work), "계단");
    const chat = start({ labels: root, model: "claude-opus-5-6" });
    await chat.begins();
    const revision = await chat.revision();
    const seen: Seen = { noted: false, isOver: false };
    let [waits, isInEvent, isReadFailed] = [0, false, false];
    let done = () => {};
    const isDone = new Promise<void>((resolve) => (done = resolve));
    const wait = async (isRead: boolean) => {
      if (waits++ !== at) return;
      isInEvent = true;
      await event(chat, seen);
      isInEvent = false;
      if (!fails) return;
      isReadFailed = isRead;
      throw new Error("failed");
    };
    // A record that the event itself asks for is no wait of this end.
    chat.world.planning = () => (isInEvent ? isLate && isDone : wait(true));
    const isDeleted = await endWork(chat.agent as any, "stairs", chat.paseo as any, async () => {
      await wait(false);
      await endWorkPage(home, "stairs", revision);
      await wait(false);
    }).then(() => true, () => false);
    delete chat.world.planning;
    if (isDeleted && !isReadFailed && !seen.isOver) seen.noted = true;
    const isReached = waits > at;
    if (!isReached) await event(chat, seen);
    done();
    await seen.late;
    await chat.turnEnds();

    const isRaised = seen.noted && !existsSync(page("stairs")) && (chat.live!.metadata as any)[WORK] !== "ramp";
    const where = isReached ? `at wait ${at + 1}` : "once it is done";
    assert.deepEqual([chat.modes, chat.logged()], [isRaised ? [["a", "bypassPermissions", "claude"]] : [], isReadFailed ? 1 : 0], where);
    // Whatever was noted is gone with the turn.
    Object.assign(chat.live!, { currentModeId: "default", metadata: {} });
    rmSync(page("stairs"), { force: true });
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
