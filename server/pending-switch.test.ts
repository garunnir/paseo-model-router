import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createPendingSwitches, SWITCH_TTL_MS } from "./pending-switch.ts";

const OPUS = "claude-opus-5-6";

describe("the model a chat is being moved to", () => {
  it("is taken once, by the session of that chat on that provider", () => {
    const moves = createPendingSwitches();
    moves.expect("a", "claude", OPUS);
    assert.equal(moves.take("b", "claude"), null);
    assert.equal(moves.take("a", "claude"), OPUS);
    assert.equal(moves.take("a", "claude"), null);
  });
  it("a session created on another provider leaves the move behind", () => {
    const moves = createPendingSwitches();
    moves.expect("a", "claude", OPUS);
    assert.equal(moves.take("a", "codex"), null);
    assert.equal(moves.take("a", "claude"), null);
  });
  it("is no longer expected after a while", () => {
    let now = 0;
    const moves = createPendingSwitches(() => now);
    moves.expect("a", "claude", OPUS);
    moves.expect("b", "claude", OPUS);
    now = SWITCH_TTL_MS - 1;
    assert.equal(moves.take("a", "claude"), OPUS);
    now = SWITCH_TTL_MS;
    assert.equal(moves.take("b", "claude"), null);
  });
  it("taking one move back leaves the others, in whatever order they are taken back", () => {
    const moves = createPendingSwitches();
    const refusedLate = moves.expect("a", "codex", "gpt-6.3-astra");
    moves.expect("a", "claude", OPUS);
    const refusedFirst = moves.expect("a", "claude", "claude-sonnet-5-6");
    refusedLate.cancel();
    refusedFirst.cancel();
    refusedFirst.cancel();
    assert.equal(moves.take("a", "codex"), null);
    moves.expect("a", "claude", OPUS);
    assert.equal(moves.take("a", "claude"), OPUS);
    assert.equal(moves.take("a", "claude"), null);
  });
  it("two that wait are taken in the order they were asked for", () => {
    const moves = createPendingSwitches();
    moves.expect("a", "claude", OPUS);
    moves.expect("a", "codex", "gpt-6.3-astra");
    assert.equal(moves.take("a", "claude"), OPUS);
    assert.equal(moves.take("a", "codex"), "gpt-6.3-astra");
  });
  it("a move that names no model gives none", () => {
    const moves = createPendingSwitches();
    moves.expect("a", "claude", undefined);
    assert.equal(moves.take("a", "claude"), null);
  });
});
