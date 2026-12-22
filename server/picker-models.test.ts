import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { shownModelChanges, startPickerSync, wantedModels } from "./picker-models.ts";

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
  it("tries again when switching off failed", async () => {
    const calls: boolean[] = [];
    let on = true;
    let broken = false;
    const sync = startPickerSync(async () => on, async (v) => {
      calls.push(v);
      if (broken) throw new Error("expected by this test");
    }, { intervalMs: 1e6, stamp: () => "1" });
    await settle();
    on = false; broken = true; sync.changed(); await settle();
    broken = false; sync.changed(); await settle();
    sync.changed(); await settle();
    sync.stop();
    assert.deepEqual(calls, [true, false, false]);
  });
  it("leaves the user's checkmarks alone when it was off from the start", async () => {
    const calls: boolean[] = [];
    const sync = startPickerSync(async () => false, async (v) => void calls.push(v), { intervalMs: 1e6, stamp: () => "1" });
    await settle();
    sync.stop();
    assert.deepEqual(calls, []);
  });
  it("syncs at start, on a profile change and on a switch, and stays quiet while off", async () => {
    const calls: boolean[] = [];
    let on: boolean | null = null;
    let stamp: string | null = "1";
    const sync = startPickerSync(async () => on, async (v) => void calls.push(v), { intervalMs: 1e6, stamp: () => stamp });
    const change = async () => { sync.changed(); await settle(); };
    await settle();
    assert.deepEqual(calls, []);
    on = true; await change();
    await change();
    assert.deepEqual(calls, [true]);
    stamp = null; await change();
    stamp = "2"; await change();
    on = false; await change();
    stamp = "3"; await change();
    on = true; await change();
    sync.stop();
    assert.deepEqual(calls, [true, true, false, true]);
  });
});
