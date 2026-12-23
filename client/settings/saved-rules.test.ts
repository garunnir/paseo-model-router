import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProfileRule } from "../../shared/policy.ts";
import { withUnseen } from "./saved-rules.ts";

const rule = (profileId: string, enabled: boolean): ProfileRule => ({ profileId, enabled, roles: ["primary"] });

test("editing one profile keeps the saved rule of a profile that is not on screen", () => {
  // `gone` was switched off, then left Paseo's config; `y` is edited meanwhile.
  const saved = [rule("gone", false), rule("y", false), rule("z", true)];
  assert.deepEqual(withUnseen(saved, [rule("z", true), rule("y", true)]), [rule("z", true), rule("y", true), rule("gone", false)]);
  assert.deepEqual(withUnseen([], [rule("y", true)]), [rule("y", true)]);
});
