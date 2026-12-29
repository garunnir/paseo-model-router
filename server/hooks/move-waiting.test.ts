// A save, the three seconds after it, and the chats that wait for their agents then.

import assert from "node:assert/strict";
import { NOBODY_URGENT } from "../routing/test-fixtures.ts";
import { describe, it, type TestContext } from "node:test";
import { DEFAULT_ROUTER_SETTINGS, ruleLists, type RouterSettings } from "../../shared/policy.ts";
import { testOutside } from "../test-folder.ts";
import { addChatMove, createChatMove } from "./move-chat.ts";
import { addWaitingMove, SETTLE_MS } from "./move-waiting.ts";

testOutside();

const PROFILES = [
  { id: "carbon", name: "Carbon", provider: "antigravity", model: "gemini-4-carbon", modeId: "full-access" },
  { id: "neon", name: "Neon", provider: "antigravity", model: "gemini-4-neon", modeId: "full-access" },
  { id: "opus", name: "Opus", provider: "claude", model: "claude-opus-5-6", modeId: "auto" },
];
const usage = (providerId: string, id: string, remainingPct: number) => ({
  providerId, status: "available", fetchedAt: new Date().toISOString(), windows: [{ id, label: id, remainingPct }],
});
const switches = (off: string[]): Partial<RouterSettings> => {
  const rules = PROFILES.map(({ id }) => ({ profileId: id, enabled: !off.includes(id), roles: ["primary" as const] }));
  return { entries: ruleLists({ dev: rules, orche: rules, art: rules, writing: rules }) };
};
const NEON_OFF = switches(["neon"]);

/** A chat of the user's on Neon that waits for one agent. */
const waiting = (id: string, rest: object = {}) => ({
  id, provider: "antigravity", model: "gemini-4-neon", workspaceId: "w", cwd: "", status: "idle", labels: {}, metadata: {}, pendingPermissions: [], waitingOn: 1, ...rest,
});
type Chat = ReturnType<typeof waiting> & Record<string, any>;

function start(t: TestContext, chats: Chat[], { pageSize = 200, geminiLeft = 80 } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const errors = t.mock.method(console, "error", () => {}).mock;
  let saved: RouterSettings | null = { ...DEFAULT_ROUTER_SETTINGS, blockedProviders: [], ...switches([]) };
  let listener: (() => void) | undefined;
  let turnAfter: any;
  const lists: any[] = [];
  const sent: { chat: string; to: string; text: string }[] = [];
  const during: { list?: () => void; refresh?: (id: string) => void; send?: (id: string) => Promise<void> | void } = {};
  let opened = 0;
  let running = 0;
  let sending = 0;
  const paseo: any = {
    config: { get: async () => ({ config: { agentProfiles: PROFILES } }) },
    providers: {
      listAvailable: async () => null,
      listUsage: async () => ({ providers: [usage("claude", "weekly", 80), usage("antigravity", "gemini-weekly", geminiLeft)] }),
    },
    agents: {
      list: async (options: any) => {
        lists.push(options);
        during.list?.();
        const from = Number(options.page.cursor ?? 0);
        const next = from + pageSize;
        const hasMore = next < chats.length;
        return { entries: chats.slice(from, next).map((agent) => ({ agent: { ...agent } })), pageInfo: { hasMore, nextCursor: hasMore ? String(next) : null, prevCursor: null } };
      },
      ref: (id: string) => ({ refresh: async () => (during.refresh?.(id), { agent: { ...chats.find((chat) => chat.id === id)! } }) }),
    },
  };
  const server = { addHook: (_: string, hook: any) => ((turnAfter = hook), () => {}), notifications: { send: async () => {} } } as any;
  const policy = { read: async () => saved } as any;
  const moveChat = createChatMove(server, policy, NOBODY_URGENT, async ({ agentId, profile, text }) => {
    sent.push({ chat: agentId, to: profile.model!, text });
    sending += 1;
    await during.send?.(agentId);
    sending -= 1;
    Object.assign(chats.find((chat) => chat.id === agentId)!, { provider: profile.provider, model: profile.model, status: "running" });
    return { status: "sent" };
  });
  addChatMove(server, moveChat);
  const stop = addWaitingMove({ subscribe: (told) => ((listener = told), () => (listener = undefined)) }, policy, moveChat, async (use) => {
    opened += 1;
    running += 1;
    await use(paseo).finally(() => (running -= 1));
  });
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  /** Until the round is over or stands at a send: it reads folders, so no number of turns is enough on a busy machine. */
  const settle = async () => {
    for (let i = 0; i < 10; i++) await turn();
    while (running > 0 && sending === 0) await turn();
  };
  const atSend = async () => {
    while (sending === 0) await turn();
  };
  return {
    lists, sent, during, stop, settle, atSend,
    opened: () => opened,
    moved: () => sent.map(({ chat, to }) => [chat, to]),
    errors: () => errors.calls.map((call) => call.arguments.join(" ")),
    save(change: Partial<RouterSettings> | null) {
      saved = change && { ...saved!, ...change };
      listener?.();
    },
    async passes(ms: number) {
      t.mock.timers.tick(ms);
      await settle();
    },
    turnEnds: (chat: Chat) => turnAfter({ agent: { ...chat }, outcome: { kind: "completed" } }, { paseo }) as Promise<void>,
  };
}

describe("chats that wait for their agents, when the policy is saved", () => {
  it("nothing is done before a save, however the policy stands", async (t) => {
    const world = start(t, [waiting("a")]);
    await world.passes(60_000);
    assert.equal(world.opened(), 0);
  });
  it("one on a model switched off goes on with another, and is told that its agents are still at work", async (t) => {
    const world = start(t, [waiting("a")]);
    world.save(NEON_OFF);
    await world.passes(SETTLE_MS);
    assert.deepEqual(world.moved(), [["a", "gemini-4-carbon"]]);
    assert.match(world.sent[0].text, /switched off in Model Router/);
    assert.match(world.sent[0].text, /still running and will report back here: do not redo or restart/);
    assert.deepEqual(world.errors(), []);
  });
  it("saves in a row are looked at once, by what was saved last", async (t) => {
    const world = start(t, [waiting("a")]);
    world.save(NEON_OFF);
    await world.passes(SETTLE_MS - 1);
    world.save(switches(["neon", "carbon"]));
    await world.passes(SETTLE_MS - 1);
    assert.equal(world.opened(), 0);
    await world.passes(1);
    assert.deepEqual([world.opened(), world.moved()], [1, [["a", "claude-opus-5-6"]]]);
  });
  it("every page of the list is read, each chat moved once", async (t) => {
    const world = start(t, [waiting("a"), waiting("b", { model: "gemini-4-carbon" }), waiting("c"), waiting("d"), waiting("e")], { pageSize: 2 });
    world.save(NEON_OFF);
    await world.passes(SETTLE_MS);
    assert.deepEqual(world.moved().map(([chat]) => chat), ["a", "c", "d", "e"]);
    assert.deepEqual(world.lists.map(({ page }) => [page.limit, page.cursor]), [[200, undefined], [200, "2"], [200, "4"]]);
  });
  it("leaves these alone", async (t) => {
    const chats = {
      "at rest": { waitingOn: 0 },
      "a daemon that does not say what it waits for": { waitingOn: undefined },
      "work of its own": { backgroundWork: { count: 1 }, waitingOn: 1 },
      "work of its own beside its agents": { backgroundWork: { count: 1 }, waitingOn: 2 },
      working: { status: "running" },
      starting: { status: "initializing" },
      "in a turn": { activeTurn: { id: "t" } },
      asking: { pendingPermissions: [{ id: "p" }] },
      archived: { archivedAt: "2026-12-28" },
      "in no workspace": { workspaceId: undefined },
      delegated: { labels: { "model-router.origin": "delegated" } },
      "of another agent": { labels: { "paseo.parent-agent-id": "p" } },
      queued: { labels: { "sq.run": "1" } },
      hidden: { background: true },
      "on a model still on": { model: "gemini-4-carbon" },
      "on a model no profile runs": { model: "gemini-9-unlisted" },
    };
    const world = start(t, Object.entries(chats).map(([id, rest]) => waiting(id, rest)));
    world.save(NEON_OFF);
    await world.passes(SETTLE_MS);
    assert.deepEqual([world.opened(), world.moved(), world.errors()], [1, [], []]);
  });
  it("a heartbeat is no work of its own", async (t) => {
    const world = start(t, [waiting("a", { backgroundWork: { count: 1, runningCount: 0 } })]);
    world.save(NEON_OFF);
    await world.passes(SETTLE_MS);
    assert.equal(world.sent.length, 1);
  });
  it("a quota floor moves none of them", async (t) => {
    const world = start(t, [waiting("a")], { geminiLeft: 1 });
    world.save({ quotaThresholds: { fiveHour: 5, weekly: 5 } });
    await world.passes(SETTLE_MS);
    assert.deepEqual([world.opened(), world.moved()], [1, []]);
  });
  it("one on a provider blocked by the save is moved off it", async (t) => {
    const world = start(t, [waiting("a")]);
    world.save({ blockedProviders: ["antigravity"] });
    await world.passes(SETTLE_MS);
    assert.deepEqual(world.moved(), [["a", "claude-opus-5-6"]]);
    assert.match(world.sent[0].text, /provider blocked/);
  });
  it("with the moving switched off, or a policy nobody can read, the daemon is not even asked", async (t) => {
    const world = start(t, [waiting("a")]);
    world.save({ ...NEON_OFF, midSessionSwitch: "off" });
    await world.passes(SETTLE_MS);
    world.save(null);
    await world.passes(SETTLE_MS);
    assert.deepEqual([world.opened(), world.moved()], [0, []]);
  });
  it("the policy and the chat count as they are just before the send", async (t) => {
    const world = start(t, [waiting("a"), waiting("b")]);
    world.during.list = () => world.save(switches([]));
    world.save(NEON_OFF);
    await world.passes(SETTLE_MS);
    assert.deepEqual(world.moved(), []);

    // Switched on again once the chat was found: what is left is a floor, which moves none of them.
    t.mock.timers.reset();
    const atFloor = start(t, [waiting("a")], { geminiLeft: 1 });
    atFloor.during.refresh = () => atFloor.save(switches([]));
    atFloor.save(NEON_OFF);
    await atFloor.passes(SETTLE_MS);
    assert.deepEqual([atFloor.opened(), atFloor.moved()], [1, []]);

    // While the first is moved: the agent of the second reports, and wakes it.
    const other = [waiting("a"), waiting("b") as Chat];
    t.mock.timers.reset();
    const later = start(t, other);
    later.during.send = () => void Object.assign(other[1], { status: "running" });
    later.save(NEON_OFF);
    await later.passes(SETTLE_MS);
    assert.deepEqual(later.moved().map(([chat]) => chat), ["a"]);
  });
  it("a chat whose turn ends meanwhile is moved once", async (t) => {
    const chat: Chat = waiting("a");
    const world = start(t, [chat]);
    let finish = () => {};
    world.during.send = () => new Promise<void>((resolve) => (finish = resolve));
    world.save(NEON_OFF);
    await world.passes(SETTLE_MS);
    await world.turnEnds(chat);
    finish();
    await world.settle();
    assert.equal(world.sent.length, 1);
    // And the other way round: the turn's end came first.
    chat.model = "gemini-4-neon";
    chat.status = "idle";
    const byTurn = world.turnEnds(chat);
    await world.atSend();
    world.save(NEON_OFF);
    await world.passes(SETTLE_MS);
    finish();
    await byTurn;
    await world.settle();
    assert.equal(world.sent.length, 2);
  });
  it("a plugin that stops moves nobody any more", async (t) => {
    const world = start(t, [waiting("a"), waiting("b")]);
    world.save(NEON_OFF);
    world.stop();
    await world.passes(SETTLE_MS);
    assert.equal(world.opened(), 0);
    t.mock.timers.reset();
    const later = start(t, [waiting("a"), waiting("b")]);
    later.during.send = () => later.stop();
    later.save(NEON_OFF);
    await later.passes(SETTLE_MS);
    assert.deepEqual(later.moved().map(([chat]) => chat), ["a"]);
  });
});
