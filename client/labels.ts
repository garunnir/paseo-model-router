import { CATEGORIES, type Category, type ProfileRole } from "../shared/policy.ts";
import type { EffectiveProfileRow } from "../shared/route.ts";
import type { QuotaWindowKind } from "../shared/usage.ts";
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
