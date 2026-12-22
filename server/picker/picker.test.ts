import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { startPickerSync } from "./picker-sync.ts";
import { shownModelChanges, wantedModels } from "./shown-models.ts";

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("picker models", () => {
  it("collects each provider's profile models once, in profile order", () => {
    const wanted = wantedModels([
      { provider: "claude", model: "b" },
      { provider: "codex", model: "x" },
      { provider: "claude", model: "a" },
      { provider: "claude", model: "b" },
      { provider: "claude", model: null },
    ]);
    assert.deepEqual([...wanted], [["claude", ["b", "a"]], ["codex", ["x"]]]);
  });
  it("sets the shown models of providers with a profile, and only where they differ", () => {
    const providers = { claude: { shownModels: ["a"] }, codex: { shownModels: ["x"] }, other: { shownModels: ["mine"] }, lean: { extends: "claude" } };
    const wanted = new Map([["claude", ["b", "a"]], ["codex", ["x"]], ["new", ["n"]], ["lean", ["a"]]]);
    assert.deepEqual(shownModelChanges(providers, wanted, true), [["claude", ["b", "a"]], ["new", ["n"]]]);
  });
  it("shows every model again when switched off", () => {
    const providers = { claude: { shownModels: ["a"] }, codex: { shownModels: [] }, plain: {} };
    assert.deepEqual(shownModelChanges(providers, new Map([["claude", ["a"]]]), false), [["claude", []]]);
  });
  const profiles = (...models: string[]) => models.map((model) => ({ provider: "claude", model }));
  it("syncs at start, on a profile change and on a switch, and stays quiet otherwise", async () => {
    const calls: boolean[] = [];
    let on: boolean | null = null;
    let models = profiles("a");
    const sync = startPickerSync(async () => on, async (v) => void calls.push(v), { read: () => models });
    const change = async () => { sync.changed(); await settle(); };
    await settle();
    assert.deepEqual(calls, []);
    on = true; await change();
    await change();
    assert.deepEqual(calls, [true]);
    models = profiles("a", "b"); await change();
    on = false; await change();
    models = profiles("b"); await change();
    on = true; await change();
    sync.stop();
    assert.deepEqual(calls, [true, true, false, true]);
  });
  it("leaves the user's checkmarks alone when it was off from the start", async () => {
    const calls: boolean[] = [];
    const sync = startPickerSync(async () => false, async (v) => void calls.push(v), { read: () => profiles("a") });
    await settle();
    sync.stop();
    assert.deepEqual(calls, []);
  });
  it("runs again by itself after a failure, and only then", async () => {
    const calls: boolean[] = [];
    let on = true;
    let broken = false;
    const sync = startPickerSync(async () => on, async (v) => {
      calls.push(v);
      if (!broken) return;
      broken = false;
      throw new Error("expected by this test");
    }, { read: () => profiles("a"), retryMs: 5 });
    await settle();
    on = false; broken = true; sync.changed();
    await new Promise((resolve) => setTimeout(resolve, 60));
    sync.stop();
    assert.deepEqual(calls, [true, false, false]);
  });
  it("does not lose a change that arrives during a sync", async () => {
    let models = profiles("a");
    let synced = 0;
    const sync = startPickerSync(async () => true, async () => {
      if (synced++ === 0) { models = profiles("b"); sync.changed(); }
    }, { read: () => models });
    await settle();
    sync.stop();
    assert.equal(synced, 2);
  });
  it("tells a subscriber the limit at once and on each change, null when everything is shown", async () => {
    const seen: unknown[] = [];
    let on = true;
    let models = profiles("a");
    const sync = startPickerSync(async () => on, async () => {}, { read: () => models });
    await settle();
    const stop = sync.subscribe((m) => void seen.push(m?.map((x) => x.model) ?? null));
    const change = async () => { sync.changed(); await settle(); };
    await change();
    models = profiles("a", "b"); await change();
    on = false; await change();
    stop();
    on = true; await change();
    sync.stop();
    assert.deepEqual(seen, [["a"], ["a", "b"], null]);
  });
});
