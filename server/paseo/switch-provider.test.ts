// The daemon is a stand-in: what it was asked, and which move the plugin still expects afterwards.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pendingSwitches } from "../pending-switch.ts";
import { sendWithProfile } from "./switch-provider.ts";

const OPUS = { provider: "claude", model: "claude-opus-5-6", modeId: "auto", thinkingOptionId: "high" };
const SONNET = { ...OPUS, model: "claude-sonnet-5-6" };
const RUNNING = "Cannot switch provider while agent a is running";
const refusal = (message: string) => Object.assign(new Error(message), { name: "AgentProviderSwitchError" });

/** `answers`: what the daemon does with each switch it is asked for, in order. */
async function send(answers: (() => unknown)[], profile = OPUS) {
  const asked: any[][] = [];
  const daemon = {
    switchAgentProvider: async (agentId: string, input: any) => (assert.equal(mirror.at(-1).provider, input.provider), assert.equal(mirror.at(-1).model, input.model ?? null), asked.push(["switch", agentId, input]), answers.shift()!()),
    applyAgentConfig: async (_agentId: string, config: object) => void asked.push(["config", config]),
    sendAgentMessage: async (_agentId: string, text: string, options: object) => void asked.push(["message", text, options]),
  };
  const connect = async (_clientId: string, use: (daemon: any) => Promise<any>) => use(daemon);
  let mirror: any;
  const paseo = { agents: { ref: () => ({ setMetadata: async (patch: any) => { mirror = patch["model-router.pendingMoves"]; } }) } } as any;
  const result = await sendWithProfile({ paseo, agentId: "a", profile: profile as any, text: "go on", messageId: "m" }, connect).catch((err: Error) => err);
  return { asked, result };
}
const refuse = (message: string) => () => {
  throw refusal(message);
};
/** As the open hook asks when Paseo creates the session on Claude; empties the chat's list. */
const opens = () => {
  const model = pendingSwitches.take("a", "claude");
  pendingSwitches.take("a", "nobody");
  return model;
};

describe("sending a message with another profile", () => {
  it("sent: the session it opens is told the model, and nothing is left", async () => {
    let told: string | null = null;
    const { asked, result } = await send([() => void (told = pendingSwitches.take("a", "claude"))]);
    assert.deepEqual([result, told, opens()], [{ status: "sent" }, OPUS.model, null]);
    assert.deepEqual([asked.length, asked[0][2].provider, asked[0][2].model, asked[0][2].messageId], [1, "claude", OPUS.model, "m"]);
  });
  it("sent without a new session: nothing is left either", async () => {
    await send([() => {}]);
    assert.equal(opens(), null);
  });
  it("on the same provider: settings and message go to the chat as it is, and no move is expected", async () => {
    const { asked, result } = await send([refuse("Agent a is already using provider 'claude'")]);
    assert.deepEqual([result, opens()], [{ status: "sent" }, null]);
    assert.deepEqual(asked.slice(1), [
      ["config", { modelId: OPUS.model, modeId: "auto", thinkingOptionId: "high" }],
      ["message", "go on", { messageId: "m-same" }],
    ]);
  });
  it("while a turn runs it waits in the queue, and so does the move", async () => {
    const { asked, result } = await send([refuse(RUNNING), () => {}]);
    assert.deepEqual([result, opens()], [{ status: "queued" }, OPUS.model]);
    assert.deepEqual([asked[1][2].messageId, asked[1][2].activeTurnBehavior], ["m-queued", "queue"]);
  });
  it("refused, at once or by the queue: no move is expected", async () => {
    for (const answers of [[refuse("no such provider")], [refuse(RUNNING), refuse("the queue is full")]]) {
      const { result } = await send(answers);
      assert.equal((result as any).status, "refused");
      assert.equal(opens(), null);
    }
  });
  it("an error that is not the daemon's refusal goes to the caller, and the move stays: the message may have arrived", async () => {
    for (const before of [[], [refuse(RUNNING)]]) {
      const { result } = await send([...before, () => { throw new Error("connection lost"); }]);
      assert.match(String(result), /connection lost/);
      assert.equal(opens(), OPUS.model);
    }
  });
  it("a second send that opens no session leaves the move that waits in the queue", async () => {
    for (const second of [[refuse("Agent a is already using provider 'claude'")], [refuse("no such provider")], [refuse(RUNNING), refuse("the queue is full")]]) {
      await send([refuse(RUNNING), () => {}]);
      await send(second, SONNET);
      assert.equal(opens(), OPUS.model);
    }
  });
});
