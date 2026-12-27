// The hold on the orchestrator of a work, through its two hooks. Pages are read from a folder of the test's own.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, beforeEach, describe, it, mock } from "node:test";

const home = mkdtempSync(path.join(tmpdir(), "model-router-hold-"));
process.env.PASEO_HOME = home;
writeFileSync(path.join(home, "config.json"), JSON.stringify({ plugins: { "model-router": { path: home } } }));
const { addOrchestratorHold } = await import("./hold-orchestrator.ts");
const pages = path.join(home, "work-pages");
beforeEach(() => {
  mkdirSync(pages, { recursive: true });
  writeFileSync(path.join(pages, "stairs.md"), "계단");
});
afterEach(() => {
  mock.restoreAll();
  rmSync(pages, { recursive: true, force: true });
});
after(() => rmSync(home, { recursive: true, force: true }));

const WORK = "model-router.work";
const root = { "model-router.origin": "root", [WORK]: "stairs" };
const unit = { "model-router.origin": "delegated", [WORK]: "stairs" };
const edit = { kind: "tool", name: "Write", detail: { type: "write", filePath: "a.md" } };
const pick = { kind: "tool", name: "pick_model", mcp: { server: "paseo", tool: "pick_model" } };
const shell = (command: string) => ({ kind: "tool", name: "Bash", detail: { type: "shell", command } });
/** What is asked of Paseo while it does not work. */
interface Broken { record?: boolean; answer?: boolean; mode?: boolean }

function start(record: Record<string, unknown> | null, { provider = "claude", background = false, broken = {} as Broken } = {}) {
  const logged = mock.method(console, "error", () => {}).mock;
  const hooks: Record<string, any> = {};
  const answers: any[] = [];
  const modes: string[][] = [];
  const live = record && { currentModeId: "default", labels: {}, metadata: {}, ...record };
  const paseo = { agents: { ref: (id: string) => ({
    refresh: async () => {
      if (broken.record) throw new Error("no record");
      return live && { agent: live };
    },
    respondToPermission: async (answer: any) => {
      if (broken.answer) throw new Error("already answered");
      answers.push({ id, ...answer });
    },
  }) } };
  addOrchestratorHold({ addHook: (name: string, hook: any) => ((hooks[name] = hook), () => {}) } as any, async (id, mode, expected) => {
    if (broken.mode) throw new Error("Finish or stop the current turn");
    modes.push([id, mode, expected]);
    if (live) live.currentModeId = mode;
  });
  const agent = { id: "a", provider, background };
  return {
    broken,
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
    assert.match(chat.answers[0].response.message, /Hand this to a unit: `pick_model`/);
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
  it("when the work ends the chat is let go as it is: nothing is answered, no mode is changed", async () => {
    const chat = start({ labels: root });
    assert.equal(await chat.asks(edit), "deny");
    rmSync(path.join(pages, "stairs.md"));
    assert.equal(await chat.asks(edit), undefined);
    await chat.turnEnds();
    assert.deepEqual([chat.modes, chat.logged()], [[], 0]);
  });
});

it("when anything fails the request is left to the user, with a line in the log", async () => {
  for (const [record, broken] of [[{ labels: root }, { record: true }], [{ labels: root }, { answer: true }], [{ labels: { ...root, [WORK]: "../x" } }, {}]] as const) {
    const chat = start(record, { broken });
    assert.equal(await chat.asks(edit), undefined);
    assert.equal(chat.logged(), 1);
  }
});
