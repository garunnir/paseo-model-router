import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProfileRule } from "../../shared/policy.ts";
import { DEFAULT_ROUTER_SETTINGS } from "../../shared/policy.ts";
import { withPatch, withUnseen } from "./saved-rules.ts";

const rule = (profileId: string, enabled: boolean): ProfileRule => ({ profileId, enabled, roles: ["primary"] });

test("editing one profile keeps the saved rule of a profile that is not on screen, and its place", () => {
  // `gone` came first and was switched off, then left Paseo's config; `z` is switched on meanwhile.
  const saved = [rule("gone", false), rule("y", false), rule("z", false)];
  assert.deepEqual(withUnseen(saved, [rule("y", false), rule("z", true)]), [rule("gone", false), rule("y", false), rule("z", true)]);
  // In the middle of the list, while the two around it change places.
  const around = [rule("y", false), rule("gone", false), rule("z", true)];
  assert.deepEqual(withUnseen(around, [rule("z", true), rule("y", false)]), [rule("z", true), rule("gone", false), rule("y", false)]);
});

test("a profile with no saved rule comes after the saved ones, in the order of the screen", () => {
  assert.deepEqual(withUnseen([], [rule("y", true)]), [rule("y", true)]);
  const saved = [rule("gone", false), rule("y", true)];
  assert.deepEqual(withUnseen(saved, [rule("new", true), rule("y", true)]), [rule("gone", false), rule("new", true), rule("y", true)]);
});

test("the last schedule taken away leaves the document without the key, as before there were any", () => {
  const schedules = { a: { mode: "block" as const, windows: [{ days: [1], start: "10:00", end: "13:00", timezone: "local" as const }] } };
  const withOne = withPatch(DEFAULT_ROUTER_SETTINGS, { schedules });
  assert.deepEqual(withOne, { ...DEFAULT_ROUTER_SETTINGS, schedules });
  const without = withPatch(withOne, { schedules: undefined });
  assert.equal(Object.hasOwn(without, "schedules"), false);
  assert.deepEqual(without, DEFAULT_ROUTER_SETTINGS);
});
