import type { ProfileRole } from "../shared/policy.ts";
import type { QuotaWindowKind } from "../shared/usage.ts";
import type { Verdict } from "../shared/verdict.ts";

export const KIND_LABEL: Record<QuotaWindowKind, string> = { fiveHour: "5시간", weekly: "주간" };

/** In the order the screens list them. */
export const ROLE_LABEL: Record<ProfileRole, string> = {
  primary: "기본",
  light: "경량",
  advisor: "어드바이저",
  orchestrator: "오케스트레이터",
};
export const ROLES = Object.keys(ROLE_LABEL) as ProfileRole[];

/** Shown instead of the quota. */
export const VERDICT_TEXT: Partial<Record<Verdict, string>> = {
  "provider-blocked": "차단됨",
  "provider-disabled": "Paseo에서 꺼짐",
  off: "라우터에서 꺼짐",
  "usage-unknown": "사용량 미확인",
};
