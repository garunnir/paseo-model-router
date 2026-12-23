import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ROUTER_SETTINGS, RouterSettingsSchema, ruleLists } from "./policy.ts";

test("a saved policy has all four lists and no other, and every rule says whether it is on", () => {
  const rule = { profileId: "p", enabled: true, roles: ["primary"] };
  const reads = (entries: unknown) => RouterSettingsSchema.safeParse({ entries }).success;
  assert.equal(reads({ ...ruleLists({}), orche: [rule] }), true);
  // A list that is missing would switch its profiles on in development by default.
  assert.equal(reads({ orche: [rule] }), false);
  assert.equal(reads({ ...ruleLists({}), orch: [rule] }), false);
  assert.equal(reads({ ...ruleLists({}), orche: [{ profileId: "p" }] }), false);
  assert.equal(reads({ ...ruleLists({}), orche: [{ ...rule, roles: ["orchestrator"] }] }), false);
  // The shape of version 3.
  assert.equal(reads([{ ...rule, roles: { dev: ["primary"] } }]), false);
});

test("nothing saved yet: no rules, so every profile gets its default one", () => {
  assert.deepEqual(DEFAULT_ROUTER_SETTINGS.entries, ruleLists({}));
});
