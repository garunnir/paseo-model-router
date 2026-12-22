import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_ROUTER_SETTINGS } from "../../shared/policy.ts";
import { addChatMove } from "./move-chat.ts";

const PROFILES = [
  { id: "opus", name: "Opus", provider: "claude", model: "claude-opus-5-6", modeId: "auto" },
  { id: "neon", name: "Neon", provider: "antigravity", model: "gemini-4-neon", modeId: "full-access" },
];
const usage = (providerId: string, id: string, remainingPct: number) => ({
  providerId, status: "available", fetchedAt: new Date().toISOString(), windows: [{ id, label: id, remainingPct }],
});

/** A chat on Claude at its floor, with room left on Gemini. */
function start(send: (input: any) => Promise<any>, reads: object[] = []) {
  let turnAfter: any;
  const notes: { title: string; body: string }[] = [];
  const server = {
    addHook: (_name: string, hook: any) => ((turnAfter = hook), () => {}),
    notifications: { send: async (note: any) => void notes.push(note) },
  };
  const paseo = {
    config: { get: async () => ({ config: { agentProfiles: PROFILES } }) },
    providers: {
      listAvailable: async () => null,
      listUsage: async () => ({ providers: [usage("claude", "weekly", 1), usage("antigravity", "gemini-weekly", 80)] }),
    },
    agents: { ref: () => ({ refresh: async () => ({ agent: { status: "idle", model: "claude-opus-5-6", ...reads.shift() } }) }) },
  };
  // No refresh through the paseo binary in a test.
  process.env.PASEO_BIN = "no-paseo-here";
  addChatMove(server as any, { read: async () => DEFAULT_ROUTER_SETTINGS } as any, send);
  const agent = { id: "a", provider: "claude", workspaceId: "w" };
  return { notes, turnEnds: () => turnAfter({ agent, outcome: { kind: "completed" } }, { paseo }) as Promise<void> };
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
  it("a refused move is not reported as done", async (t) => {
    const error = t.mock.method(console, "error", () => {});
    const chat = start(async () => ({ status: "refused", error: "no such provider" }));
    await chat.turnEnds();
    assert.deepEqual(chat.notes, []);
    assert.match(String(error.mock.calls[0].arguments[1]), /no such provider/);
  });
});
