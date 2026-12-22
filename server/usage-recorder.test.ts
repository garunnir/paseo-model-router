import assert from "node:assert/strict";
import { test } from "node:test";
import { startRepeating } from "./usage-recorder.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("repeats after a failure, never overlaps, and stops", async () => {
  let runs = 0;
  let active = 0;
  let maxActive = 0;
  const originalError = console.error;
  console.error = () => {};
  try {
    const stop = startRepeating(
      "test",
      async () => {
        runs++;
        maxActive = Math.max(maxActive, ++active);
        await wait(30);
        active--;
        if (runs === 1) throw new Error("boom");
      },
      { firstDelayMs: 5, intervalMs: 10 },
    );
    await wait(250);
    stop();
    const atStop = runs;
    assert.ok(atStop >= 3, `expected repeated runs, got ${atStop}`);
    assert.equal(maxActive, 1);
    await wait(100);
    assert.equal(runs, atStop);
  } finally {
    console.error = originalError;
  }
});
