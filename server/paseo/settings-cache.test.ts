import assert from "node:assert/strict";
import { test } from "node:test";
import { createSettingsCache } from "./settings-cache.ts";

test("a slow read does not replace what the store said meanwhile", async () => {
  let tell: (state: object) => void = () => {};
  let answer: (state: object) => void = () => {};
  const store = {
    subscribe: (listener: typeof tell) => ((tell = listener), () => {}),
    read: () => new Promise((resolve) => (answer = resolve)),
  };
  const cache = createSettingsCache(store as any);
  const pending = cache.read();
  tell({ status: "ready", values: "new", revision: "2" });
  answer({ status: "ready", values: "old", revision: "1" });
  assert.equal(await pending, "new");
  assert.equal(await cache.read(), "new");
  // The values and the revision of one saved document, never of two.
  assert.deepEqual(await cache.readSaved(), { values: "new", revision: "2" });
});
