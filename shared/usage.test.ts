import assert from "node:assert/strict";
import { test } from "node:test";
import { quotaWindowKind } from "./usage.ts";

test("the windows OpenCode Go reports keep their kind with their length or without it", () => {
  for (const [id, label, durationSeconds, kind] of [
    ["rolling", "Rolling", 18_000, "fiveHour"],
    ["weekly", "Weekly", 604_800, "weekly"],
    ["monthly", "Monthly", 2_592_000, "weekly"],
  ] as const) {
    assert.equal(quotaWindowKind({ id, label }), kind, id);
    assert.equal(quotaWindowKind({ id, label, durationSeconds: null }), kind, id);
    assert.equal(quotaWindowKind({ id, label, durationSeconds }), kind, id);
  }
});
