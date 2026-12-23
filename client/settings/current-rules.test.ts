import assert from "node:assert/strict";
import { test } from "node:test";
import { type ProfileRule, roleTable } from "../../shared/policy.ts";
import type { EffectiveProfileRow } from "../../shared/route.ts";
import { rolesText } from "../labels.ts";
import { currentRules } from "./current-rules.ts";
import { toggleRole } from "./toggle-role.ts";

const rule = (profileId: string, enabled: boolean, roles: ProfileRule["roles"] = roleTable({ dev: ["primary"] })): ProfileRule => ({ profileId, enabled, roles });
const rows = [rule("a", true), rule("b", true), rule("new", true, roleTable({ art: ["light"] }))].map(
  (r) => ({ profile: { id: r.profileId }, rule: r }) as EffectiveProfileRow,
);

test("a save the preview does not show yet is kept, its order too", () => {
  assert.deepEqual(currentRules([rule("b", false), rule("a", true)], rows), [rule("b", false), rule("a", true), rows[2].rule]);
});
test("a rule without roles gets the ones shown, and a deleted profile's rule goes", () => {
  assert.deepEqual(currentRules([rule("gone", true), rule("a", false, roleTable({}))], rows), [rule("a", false), rows[1].rule, rows[2].rule]);
});
test("a role is switched in its own category, and the last one stays", () => {
  const both = toggleRole(roleTable({ dev: ["primary"] }), "art", "advisor");
  assert.equal(rolesText([both]), "개발 기본 / 아트 어드바이저");
  const art = toggleRole(both, "dev", "primary");
  assert.deepEqual(art, roleTable({ art: ["advisor"] }));
  assert.deepEqual(toggleRole(art, "art", "advisor"), art);
});
