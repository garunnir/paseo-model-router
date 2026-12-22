import type { ProfileRole } from "../shared/policy.ts";
import type { QuotaWindowKind } from "../shared/usage.ts";

export const KIND_LABEL: Record<QuotaWindowKind, string> = { fiveHour: "5시간", weekly: "주간" };

/** In the order the screens list them. */
export const ROLE_LABEL: Record<ProfileRole, string> = {
  primary: "기본",
  light: "경량",
  advisor: "어드바이저",
  orchestrator: "오케스트레이터",
};
export const ROLES = Object.keys(ROLE_LABEL) as ProfileRole[];
