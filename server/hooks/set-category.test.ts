import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setCategory } from "./set-category.ts";

const KEY = "model-router.category";
const IDLE = { status: "idle", labels: {}, metadata: {}, pendingPermissions: [], backgroundWork: { count: 0 } };

/** `reads`: what the chat looks like each time it is asked, on top of an idle one; the last answer stays. */
function chat(reads: (object | null)[], reload: () => Promise<unknown> = async () => {}) {
  const did: unknown[] = [];
  const next = () => (reads.length > 1 ? reads.shift() : reads[0]);
  const ref = {
    refresh: async () => {
      const read = next();
      return read && { agent: { ...IDLE, ...read } };
    },
    setMetadata: async (patch: Record<string, unknown>) => void did.push(patch[KEY]),
    reload: async () => (did.push("reload"), reload()),
  };
  return { did, set: (category: "dev" | "art" | "writing" | "orche") => setCategory({ agents: { ref: () => ref } } as any, "a", category) };
}

describe("changing a chat's category", () => {
  it("saves it, then reopens the chat", async () => {
    const idle = chat([{}]);
    assert.deepEqual(await idle.set("art"), { status: "set" });
    assert.deepEqual(idle.did, ["art", "reload"]);
  });
  it("a closed chat is not opened for it", async () => {
    const closed = chat([{ status: "closed" }]);
    await closed.set("art");
    assert.deepEqual(closed.did, ["art"]);
  });
  it("the category it has already costs nothing", async () => {
    const same = chat([{ labels: { [KEY]: "art" } }]);
    assert.deepEqual(await same.set("art"), { status: "set" });
    assert.deepEqual(same.did, []);
  });
  it("keeps the resident assistant in the orchestrator category", async () => {
    const pas = chat([{ labels: { pas: "main", mr: "orche:root" } }]);
    assert.deepEqual(await pas.set("dev"), {
      status: "refused",
      reason: "상주 비서는 오케스트레이터 역할로 고정됩니다.",
    });
    assert.deepEqual(pas.did, []);
  });
  it("is refused, untouched, while the chat cannot be reopened", async () => {
    const cases: [object | null, RegExp][] = [
      [null, /없는 대화/],
      [{ archivedAt: "2026-12-23" }, /보관/],
      [{ labels: { "sq.run": "1" } }, /연속 세션/],
      [{ status: "running" }, /작업 중/],
      [{ status: "initializing" }, /작업 중/],
      [{ activeTurn: { turnId: "t" } }, /작업 중/],
      [{ pendingPermissions: [{}] }, /권한 요청/],
      [{ backgroundWork: { count: 1 } }, /백그라운드/],
      [{ backgroundWork: { count: 2, runningCount: 1, heartbeatCount: 1 } }, /백그라운드/],
    ];
    for (const [state, reason] of cases) {
      const busy = chat([state]);
      const result = await busy.set("art");
      assert.equal(result.status, "refused");
      assert.match(result.reason ?? "", reason);
      assert.deepEqual(busy.did, []);
    }
  });
  it("a heartbeat does not stand in the way: Paseo keeps it, and it outlives the reopening", async () => {
    const waiting = chat([{ backgroundWork: { count: 1, runningCount: 0, heartbeatCount: 1 } }]);
    assert.deepEqual(await waiting.set("art"), { status: "set" });
    assert.deepEqual(waiting.did, ["art", "reload"]);
  });
  it("a turn that starts meanwhile is not interrupted, and the old choice comes back", async () => {
    const started = chat([{ metadata: { [KEY]: "writing" } }, { status: "running" }]);
    assert.equal((await started.set("art")).status, "refused");
    assert.deepEqual(started.did, ["art", "writing"]);
  });
  it("a reopening that fails takes the choice back and says so", async () => {
    const broken = chat([{}], async () => Promise.reject(new Error("no such provider")));
    await assert.rejects(broken.set("art"), /역할을 바꾸지 못했습니다. no such provider/);
    assert.deepEqual(broken.did, ["art", "reload", null]);
  });
});
