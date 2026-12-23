import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProfileRule } from "../../shared/policy.ts";
import type { EffectiveProfileRow } from "../../shared/route.ts";
import { rolesText } from "../labels.ts";
import { currentRules } from "./current-rules.ts";

const rule = (profileId: string, enabled: boolean, roles: ProfileRule["roles"] = ["primary"]): ProfileRule => ({ profileId, enabled, roles });
const rows = [rule("a", true), rule("b", true), rule("new", true, ["light"])].map(
  (r) => ({ profile: { id: r.profileId }, rule: r }) as EffectiveProfileRow,
);

test("a save the preview does not show yet is kept, its order too", () => {
  assert.deepEqual(currentRules([rule("b", false), rule("a", true)], rows), [rule("b", false), rule("a", true), rows[2].rule]);
});
test("a rule without roles gets the ones shown, and a deleted profile's rule goes", () => {
  assert.deepEqual(currentRules([rule("gone", true), rule("a", false, [])], rows), [rule("a", false), rows[1].rule, rows[2].rule]);
});
test("of two rules for one profile the first is kept, as routing goes by it", () => {
  assert.deepEqual(currentRules([rule("a", false), rule("a", true), rule("b", true)], rows).slice(0, 2), [rule("a", false), rule("b", true)]);
});
test("the roles text joins an employee's profiles per category and leaves out what is switched off", () => {
  const row = (roles: ProfileRule["roles"], verdict = "ok") => ({ rule: rule("x", true, roles), verdict }) as EffectiveProfileRow;
  const text = rolesText({ dev: [row(["advisor"]), row(["primary"])], art: [row(["light"], "off")], writing: [row(["primary"])], orche: [] });
  assert.equal(text, "개발 기본·어드바이저 / 글쓰기 기본");
});
