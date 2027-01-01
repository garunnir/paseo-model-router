import assert from "node:assert/strict";
import { NOBODY_URGENT } from "../routing/test-fixtures.ts";
import { describe, it } from "node:test";
import { DEFAULT_ROUTER_SETTINGS, ruleLists, type RouterSettings } from "../../shared/policy.ts";
import { testOutside } from "../test-folder.ts";
import { LIMIT_SAMPLES } from "../usage/limit-samples.ts";
import { addChatMove, createChatMove } from "./move-chat.ts";

/** A forced reading of the usage is refused here, and what the daemon has at hand is taken. */
const { asked } = testOutside();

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

/** A chat no usage puts at a floor, on whichever provider it was sent to last. */
function startAbove(chat: { provider: string; model: string }, profiles: object[], usages: object[]) {
  const before = asked.length;
  let turnAfter: any;
  const sent: any[] = [];
  const notes: { title: string; body: string }[] = [];
  const server = {
    addHook: (_name: string, hook: any) => ((turnAfter = hook), () => {}),
    notifications: { send: async (note: any) => void notes.push(note) },
  };
  const paseo = {
    config: { get: async () => ({ config: { agentProfiles: profiles } }) },
    providers: { listAvailable: async () => null, listUsage: async () => ({ providers: usages }) },
    agents: { ref: () => ({ refresh: async () => ({ agent: { status: "idle", ...chat } }) }) },
  };
  const settings: RouterSettings = { ...DEFAULT_ROUTER_SETTINGS, blockedProviders: [], unknownUsagePolicy: "allow" };
  const send = async (input: any) => {
    sent.push(input);
    chat = { provider: input.profile.provider, model: input.profile.model };
    return { status: "sent" as const };
  };
  addChatMove(server as any, createChatMove(server as any, { read: async () => settings } as any, NOBODY_URGENT, send));
  const ends = (outcome: object) => turnAfter({ agent: { id: "a", provider: chat.provider, workspaceId: "w" }, outcome }, { paseo }) as Promise<void>;
  return { sent, notes, refreshes: () => asked.length - before, completes: () => ends({ kind: "completed" }), fails: (message: string, code?: string) => ends({ kind: "failed", error: { message, code } }) };
}
const LIMIT = "You've hit your limit · resets 3pm";

describe("a turn that failed at the provider's limit", () => {
  const NEON = { provider: "antigravity", model: "gemini-4-neon" };
  const above = [usage("claude", "weekly", 80), usage("antigravity", "gemini-weekly", 60)];

  it("reads the usage anew inside the 5 minutes and moves the chat, also when that still names no floor or nothing at all", async () => {
    for (const usages of [above, [above[0]]]) {
      const chat = startAbove(NEON, PROFILES.slice(0, 2), usages);
      await chat.completes();
      await chat.completes();
      assert.deepEqual([chat.refreshes(), chat.sent.length], [1, 0]);
      await chat.fails("RESOURCE_EXHAUSTED: Individual quota reached");
      assert.equal(chat.refreshes(), 2);
      assert.deepEqual(chat.sent.map(({ agentId, profile }) => [agentId, profile.provider, profile.model]), [["a", "claude", "claude-opus-5-6"]]);
      assert.match(chat.sent[0].text, /its provider refused the last turn \(usage limit reached\)/);
      assert.match(chat.notes[0].body, /사용 한도에 걸림/);
    }
  });
  it("takes another pool of the same provider, never another model of the same pool", async () => {
    const sonnet = { id: "sonnet", name: "Sonnet", provider: "claude", model: "claude-sonnet-5-6", modeId: "auto" };
    const chat = startAbove({ provider: "claude", model: "claude-opus-5-6" }, [PROFILES[0], sonnet, PROFILES[1]], above);
    await chat.fails(LIMIT);
    assert.deepEqual(chat.sent.map(({ profile }) => profile.model), ["gemini-4-neon"]);
  });
  it("stays for any other failure", async () => {
    const chat = startAbove(NEON, PROFILES.slice(0, 2), above);
    const busy = LIMIT_SAMPLES.filter(({ kind }) => kind === "busy").map(({ message }) => message);
    for (const message of ["read ECONNRESET", "SyntaxError: Unexpected token at line 429", "Context limit reached", ...busy]) await chat.fails(message);
    assert.deepEqual([chat.sent, chat.notes], [[], []]);
  });
  it("says once that nobody can take over", async () => {
    const chat = startAbove(NEON, [PROFILES[1]], above);
    for (let turn = 0; turn < 3; turn += 1) await chat.fails("Too many requests", "429");
    assert.deepEqual([chat.sent, chat.notes.map(({ title }) => title)], [[], ["Model Router: 넘겨줄 모델 없음"]]);
  });
  it("is not passed to and fro between two pools that both refuse, and may go back once a turn went through", async () => {
    const chat = startAbove(NEON, PROFILES.slice(0, 2), above);
    await chat.fails(LIMIT);
    await chat.fails(LIMIT);
    assert.deepEqual([chat.sent.length, chat.notes.map(({ title }) => title)], [1, ["Model Router: 모델 전환", "Model Router: 넘겨줄 모델 없음"]]);
    await chat.completes();
    await chat.fails(LIMIT);
    assert.deepEqual(chat.sent.map(({ profile }) => profile.provider), ["claude", "antigravity"]);
  });
});

it("a pool that said when it has quota again takes the chat back then, not after an hour nor before", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-31T09:00:00Z") });
  for (const [said, wait, goesBack] of [["45s", 46_000, true], ["45s", 44_000, false], ["1d2h", 25 * 3_600_000, false], ["1d2h", 27 * 3_600_000, true]] as const) {
    const chat = startAbove({ provider: "antigravity", model: "gemini-4-neon" }, PROFILES.slice(0, 2), [usage("claude", "weekly", 80), usage("antigravity", "gemini-weekly", 60)]);
    await chat.fails(`Quota reached. Resets in ${said}`);
    t.mock.timers.tick(wait);
    await chat.fails(LIMIT);
    assert.deepEqual(chat.sent.map(({ profile }) => profile.provider), goesBack ? ["claude", "antigravity"] : ["claude"], `${said}, ${wait}`);
  }
});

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
  it("leaves the resident assistant to itself while its claim holds, also one made while the usage was read", async () => {
    const claimed = (claim: unknown, labels: object = { pas: "main" }) => ({ labels, metadata: { "pas.rollover": claim } });
    const soon = Date.now() + 60_000;
    const moves = async (...reads: object[]) => {
      let sends = 0;
      const chat = start(async () => ((sends += 1), { status: "sent" }), reads);
      await chat.turnEnds();
      assert.equal(chat.notes.length, sends);
      return sends;
    };
    const held = claimed({ version: 1, until: soon });
    assert.deepEqual([await moves(held), await moves({}, held)], [0, 0]);
    for (const open of [claimed({ version: 1, until: Date.now() - 1 }), claimed({ version: 2, until: soon }), claimed(null), claimed({ version: 1, until: soon }, {}), { labels: { pas: "main" } }]) {
      assert.equal(await moves(open, open), 1);
    }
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
