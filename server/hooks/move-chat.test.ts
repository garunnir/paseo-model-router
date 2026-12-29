import assert from "node:assert/strict";
import { NOBODY_URGENT } from "../routing/test-fixtures.ts";
import { describe, it } from "node:test";
import { DEFAULT_ROUTER_SETTINGS, ruleLists, type RouterSettings } from "../../shared/policy.ts";
import { testOutside } from "../test-folder.ts";
import { addChatMove, createChatMove } from "./move-chat.ts";

testOutside();

const PROFILES = [
  { id: "opus", name: "Opus", provider: "claude", model: "claude-opus-5-6", modeId: "auto" },
  { id: "neon", name: "Neon", provider: "antigravity", model: "gemini-4-neon", modeId: "full-access" },
  { id: "astra", name: "Astra", provider: "codex", model: "gpt-6.3-astra", modeId: "full-access" },
];
const usage = (providerId: string, id: string, remainingPct: number) => ({
  providerId, status: "available", fetchedAt: new Date().toISOString(), windows: [{ id, label: id, remainingPct }],
});

/** A chat on Claude at its floor, with room left on Gemini. */
function start(send: (input: any) => Promise<any>, reads: object[] = []) {
  let turnAfter: any;
  let saved: RouterSettings = DEFAULT_ROUTER_SETTINGS;
  /** What happens while the hook waits: for the usage, and for the state of the chat. */
  const during: { usage?: () => void; chatState?: () => void } = {};
  const notes: { title: string; body: string }[] = [];
  const server = {
    addHook: (_name: string, hook: any) => ((turnAfter = hook), () => {}),
    notifications: { send: async (note: any) => void notes.push(note) },
  };
  const paseo = {
    config: { get: async () => ({ config: { agentProfiles: PROFILES } }) },
    providers: {
      listAvailable: async () => null,
      listUsage: async () => (during.usage?.(), { providers: [usage("claude", "weekly", 1), usage("antigravity", "gemini-weekly", 80), usage("codex", "weekly", 80)] }),
    },
    agents: {
      ref: () => ({ refresh: async () => (during.chatState?.(), { agent: { provider: "claude", status: "idle", model: "claude-opus-5-6", ...reads.shift() } }) }),
    },
  };
  addChatMove(server as any, createChatMove(server as any, { read: async () => saved } as any, NOBODY_URGENT, send));
  const agent = { id: "a", provider: "claude", workspaceId: "w" };
  const saves = (change: Partial<RouterSettings>) => void (saved = { ...saved, ...change });
  return { notes, during, saves, turnEnds: () => turnAfter({ agent, outcome: { kind: "completed" } }, { paseo }) as Promise<void> };
}

describe("moving a chat", () => {
  it("sends the whole profile with a message that says why, then tells the user", async () => {
    const sent: any[] = [];
    const chat = start(async (input) => (sent.push(input), { status: "sent" }));
    await chat.turnEnds();
    assert.equal(sent.length, 1);
    assert.deepEqual([sent[0].agentId, sent[0].profile.provider, sent[0].profile.model], ["a", "antigravity", "gemini-4-neon"]);
    assert.match(sent[0].text, /moved from claude\/claude-opus-5-6 .*weekly quota <= 3%/);
    assert.equal(chat.notes.length, 1);
    assert.match(chat.notes[0].body, /→ Neon \(antigravity\/gemini-4-neon\)/);
  });
  it("goes to a profile of the chat's own category, as it is when the move is made", async () => {
    const art = { labels: { "model-router.category": "art" } };
    // The second read is the last one before the send: the category was changed while the usage was read.
    for (const reads of [[art, art], [{}, art]]) {
      const sent: any[] = [];
      const chat = start(async (input) => (sent.push(input), { status: "sent" }), reads);
      chat.saves({ blockedProviders: [], entries: ruleLists({ art: [{ profileId: "astra", enabled: true, roles: ["primary"] }] }) });
      await chat.turnEnds();
      assert.deepEqual(sent.map((input) => input.profile.provider), ["codex"]);
    }
  });
  it("preserves read-only restrictions acquired while usage was being read", async () => {
    for (const change of [{ currentModeId: "plan" }, { labels: { "model-router.readOnly": "true" } }]) {
      const modes: string[] = [];
      await start(async ({ profile }) => (modes.push(profile.modeId), { status: "sent" }), [{}, change]).turnEnds();
      assert.deepEqual(modes, ["plan"]);
    }
  });
  it("moves a tab an agent made for the user like any other chat", async () => {
    const tab = { labels: { "paseo.parent-agent-id": "p", "model-router.origin": "root" } };
    const sent: any[] = [];
    await start(async (input) => (sent.push(input), { status: "sent" }), [tab, tab]).turnEnds();
    assert.deepEqual(sent.map((input) => input.profile.provider), ["antigravity"]);
  });
  it("one move at a time, however many turns end meanwhile", async () => {
    let sends = 0;
    const chat = start(async () => {
      sends += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { status: "queued" };
    });
    await Promise.all([chat.turnEnds(), chat.turnEnds()]);
    assert.equal(sends, 1);
  });
  it("leaves the chat alone when the user went on or picked another model meanwhile", async () => {
    for (const meanwhile of [{ status: "running" }, { model: "claude-sonnet-5-6" }]) {
      let sends = 0;
      const chat = start(async () => ((sends += 1), { status: "sent" }), [{}, meanwhile]);
      await chat.turnEnds();
      assert.deepEqual([sends, chat.notes], [0, []]);
    }
  });
  it("goes by the policy as saved when it sends, not as it was when the turn ended", async (t) => {
    // The hook logs what it throws: a move that failed would look like one that was not made.
    const error = t.mock.method(console, "error", () => {});
    const off = [{ profileId: "neon", enabled: false, roles: ["primary" as const] }];
    const neonOff = { entries: ruleLists({ dev: off, orche: off }) };
    // Saved while the usage is read: a profile switched off is not moved to, and with the moving switched off nothing is said.
    for (const [change, said] of [[neonOff, ["Model Router: 넘겨줄 모델 없음"]], [{ midSessionSwitch: "off" }, []]] as const) {
      let sends = 0;
      const chat = start(async () => ((sends += 1), { status: "sent" }));
      chat.during.usage = () => chat.saves(change);
      await chat.turnEnds();
      assert.deepEqual([sends, chat.notes.map((note) => note.title)], [0, said]);
    }
    // Saved during the last wait before the send: the second time the hook asks whether the chat is still idle.
    let sends = 0;
    let asked = 0;
    const chat = start(async () => ((sends += 1), { status: "sent" }));
    chat.during.chatState = () => void ((asked += 1) === 2 && chat.saves(neonOff));
    await chat.turnEnds();
    assert.deepEqual([asked, sends, chat.notes], [2, 0, []]);
    assert.deepEqual(error.mock.calls.map((call) => String(call.arguments[0])).filter((line) => line.includes("move failed")), []);
  });
  it("leaves a model switched off, says so, and tells of agents still at work only when there are any", async () => {
    const off = [{ profileId: "opus", enabled: false, roles: ["primary" as const] }];
    for (const [record, told] of [[{}, false], [{ waitingOn: 1 }, true], [{ waitingOn: 1, backgroundWork: { count: 1 } }, false]] as const) {
      const sent: any[] = [];
      const chat = start(async (input) => (sent.push(input), { status: "sent" }), [record, record]);
      // Not for its floor, which is off here.
      chat.saves({ quotaThresholds: { fiveHour: 0, weekly: 0 }, entries: ruleLists({ dev: off, orche: off }) });
      await chat.turnEnds();
      assert.equal(sent[0].profile.provider, "antigravity");
      assert.match(sent[0].text, /switched off in Model Router/);
      assert.equal(/still running/.test(sent[0].text), told);
      assert.match(chat.notes[0].body, /라우터에서 꺼짐/);
    }
  });
  it("leaves the chat alone when it went to another provider with a model of the same name", async () => {
    let sends = 0;
    const chat = start(async () => ((sends += 1), { status: "sent" }), [{}, { provider: "antigravity" }]);
    await chat.turnEnds();
    assert.equal(sends, 0);
  });
  it("a refused move is not reported as done", async (t) => {
    const error = t.mock.method(console, "error", () => {});
    const chat = start(async () => ({ status: "refused", error: "no such provider" }));
    await chat.turnEnds();
    assert.deepEqual(chat.notes, []);
    assert.match(String(error.mock.calls[0].arguments[1]), /no such provider/);
  });
});
