import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { listFor, startPickerSync, wantedModels } from "./picker-models.ts";

const discovered = [
  { id: "old", label: "Old", isDefault: true },
  { id: "a", label: "A", contextWindowMaxTokens: 1, thinkingOptions: [{ id: "low", label: "Low" }, { id: "high", label: "High" }], defaultThinkingOptionId: "high" },
  { id: "b", label: "B" },
];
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
  it("lists only the wanted models, with one default and only fields the config accepts", () => {
    assert.deepEqual(listFor(["a", "b"], [], discovered), [
      { id: "a", label: "A", isDefault: true, thinkingOptions: [{ id: "low", label: "Low" }, { id: "high", label: "High", isDefault: true }] },
      { id: "b", label: "B" },
    ]);
  });
  it("keeps the current default, and a current model that discovery does not know", () => {
    const current = [{ id: "a", label: "A" }, { id: "new", label: "New", isDefault: true }];
    assert.deepEqual(listFor(["a", "new"], current, discovered)?.map((m) => [m.id, m.isDefault ?? false]), [["a", false], ["new", true]]);
  });
  it("gives no list when a wanted model is unknown", () => {
    assert.equal(listFor(["a", "typo"], [], discovered), null);
    assert.equal(listFor(["a"], [], []), null);
  });
  it("syncs at start, on a profile change and on a switch, and leaves the full lists alone while off", async () => {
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
