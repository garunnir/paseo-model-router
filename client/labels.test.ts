import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProfileRule } from "../shared/policy.ts";
import type { EffectiveProfileRow } from "../shared/route.ts";
import { rolesText } from "./labels.ts";

const rule = (profileId: string, enabled: boolean, roles: ProfileRule["roles"] = ["primary"]): ProfileRule => ({ profileId, enabled, roles });
test("the roles text joins an employee's profiles per category and leaves out what is switched off", () => {
  const row = (roles: ProfileRule["roles"], verdict = "ok") => ({ rule: rule("x", true, roles), verdict }) as EffectiveProfileRow;
  const text = rolesText({ dev: [row(["advisor"]), row(["primary"])], art: [row(["light"], "off")], writing: [row(["primary"])], orche: [] });
  assert.equal(text, "개발 기본·어드바이저 / 글쓰기 기본");
});
