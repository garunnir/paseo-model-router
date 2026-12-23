import { CATEGORIES, type Category, type ProfileRole } from "../shared/policy.ts";
import type { EffectiveProfileRow } from "../shared/route.ts";
import { type SpendReport, spendOf } from "../shared/spend.ts";
import { QUOTA_WINDOW_KINDS, type QuotaWindowKind } from "../shared/usage.ts";
import { isUsable, type Verdict } from "../shared/verdict.ts";

export const KIND_LABEL: Record<QuotaWindowKind, string> = { fiveHour: "5시간", weekly: "주간" };

/** In the order the screens list them. */
export const ROLE_LABEL: Record<ProfileRole, string> = {
  primary: "기본",
  light: "경량",
  advisor: "어드바이저",
};
export const ROLES = Object.keys(ROLE_LABEL) as ProfileRole[];

export const CATEGORY_LABEL: Record<Category, string> = { dev: "개발", art: "아트", writing: "글쓰기", orche: "오케스트레이터" };

/** "개발 기본·어드바이저 / 글쓰기 기본": what the profiles of these rows are asked for; empty = nothing. */
export function rolesText(rows: Record<Category, readonly EffectiveProfileRow[]>): string {
  return CATEGORIES.flatMap((category) => {
    const usable = rows[category].filter(isUsable);
    const roles = ROLES.filter((role) => usable.some((row) => row.rule.roles.includes(role)));
    return roles.length > 0 ? [`${CATEGORY_LABEL[category]} ${roles.map((role) => ROLE_LABEL[role]).join("·")}`] : [];
  }).join(" / ");
}

/** Shown instead of the quota. */
export const VERDICT_TEXT: Partial<Record<Verdict, string>> = {
  "provider-blocked": "차단됨",
  "provider-disabled": "Paseo에서 꺼짐",
  off: "라우터에서 꺼짐",
  "usage-unknown": "사용량 미확인",
};

/**
 * A profile's quota in one line. Where nobody reports the usage but the cost is counted, the cost says what it is:
 * paid per use once it has ever cost money, otherwise no charge (a plan or a free model). Money spent also shows on a
 * profile that is switched off.
 */
export function quotaText(row: EffectiveProfileRow, report?: SpendReport): string {
  const spend = spendOf(report, row.profile);
  const metered = report && spend && spend.everUsd > 0 ? `종량제 · ${Number(report.month.slice(5))}월 $${spend.monthUsd.toFixed(2)}` : null;
  if (row.verdict === "usage-unknown" && spend) return metered ?? "과금 없음";
  const verdict = VERDICT_TEXT[row.verdict];
  if (verdict) return metered ? `${verdict} · ${metered}` : verdict;
  return QUOTA_WINDOW_KINDS.filter((kind) => row.remaining[kind] !== null)
    .map((kind) => `${KIND_LABEL[kind]} ${row.remaining[kind]}%`)
    .join(" · ");
}
