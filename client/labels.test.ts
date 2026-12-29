import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProfileRule } from "../shared/policy.ts";
import type { EffectiveProfileRow } from "../shared/route.ts";
import type { SpendReport } from "../shared/spend.ts";
import { countdownText, quotaText, rolesText, surplusText } from "./labels.ts";

const rule = (profileId: string, enabled: boolean, roles: ProfileRule["roles"] = ["primary"]): ProfileRule => ({ profileId, enabled, roles });
test("the roles text joins an employee's profiles per category and leaves out what is switched off", () => {
  const row = (roles: ProfileRule["roles"], verdict = "ok") => ({ rule: rule("x", true, roles), verdict }) as EffectiveProfileRow;
  const text = rolesText({ dev: [row(["advisor"]), row(["primary"])], art: [row(["light"], "off")], writing: [row(["primary"])], orche: [] });
  assert.equal(text, "개발 기본·어드바이저 / 글쓰기 기본");
});

test("the quota line says what a profile is paid by where only the cost is counted", () => {
  const row = (verdict: string, model = "anthropic/claude-opus-5-6", remaining = { fiveHour: null, weekly: null }) =>
    ({ profile: { provider: "OpenCode", model }, verdict, remaining }) as EffectiveProfileRow;
  const report: SpendReport = {
    month: "2026-12",
    models: { opencode: { "anthropic/claude-opus-5-6": { everUsd: 66.2, monthUsd: 9.2301924 }, "opencode/deepseek-v4.1-flash-free": { everUsd: 0, monthUsd: 0 } } },
  };
  // Paid per use once it has ever cost money: the label stays on the 1st, when the month is back at 0.
  assert.equal(quotaText(row("usage-unknown"), report), "종량제 · 12월 $9.23");
  assert.equal(quotaText(row("usage-unknown", "opencode/deepseek-v4.1-flash-free"), report), "과금 없음");
  // Money spent shows on a profile that is switched off; no charge does not.
  assert.equal(quotaText(row("off"), report), "라우터에서 꺼짐 · 종량제 · 12월 $9.23");
  assert.equal(quotaText(row("off", "opencode/deepseek-v4.1-flash-free"), report), "라우터에서 꺼짐");
  // Nothing counted for the model, or the count not read: as before.
  assert.equal(quotaText(row("usage-unknown", "google-ai-plan/gemini-4-neon"), report), "사용량 미확인");
  assert.equal(quotaText(row("usage-unknown")), "사용량 미확인");
  assert.equal(quotaText(row("at-floor", "claude-opus-5-6", { fiveHour: 5, weekly: null } as never), report), "5시간 5%");
});

test("a countdown names its two largest units, and nothing once the reset is past or unknown", () => {
  const now = Date.parse("2026-12-29T00:00:00.000Z");
  const texts = ["2026-12-31T05:10:00Z", "2026-12-30T00:00:00Z", "2026-12-29T02:05:00Z", "2026-12-29T00:00:30Z", "2026-12-29T00:00:00Z", "soon", null].map((at) => countdownText(at, now));
  assert.deepEqual(texts, ["2일 5시간 뒤 초기화", "1일 뒤 초기화", "2시간 5분 뒤 초기화", "1분 뒤 초기화", "", "", ""]);
  assert.equal(surplusText(20.9), "+20%p 여유");
});
