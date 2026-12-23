import { SettingsCard, SettingsRow, SettingsSection } from "@getpaseo/plugin/client/ui";
import { Pressable, Text } from "react-native";
import { CATEGORIES, type Category } from "../../shared/policy.ts";
import type { PreviewSnapshot, RouteAnswer } from "../../shared/route.ts";
import { QUOTA_WINDOW_KINDS, type QuotaRemaining } from "../../shared/usage.ts";
import { CATEGORY_LABEL, KIND_LABEL, ROLE_LABEL, ROLES } from "../labels.ts";
import { FONT_SMALL, mutedText } from "./form-style.ts";
import type { PolicyForm } from "./policy-form.ts";

function formatRemainingSummary(remaining: QuotaRemaining): string | undefined {
  const parts = QUOTA_WINDOW_KINDS.filter((k) => remaining[k] !== null).map(
    (k) => `${KIND_LABEL[k]} ${remaining[k]}%`,
  );
  return parts.length > 0 ? `잔여 ${parts.join(" · ")}` : undefined;
}

function formatDecisionLine(decision: RouteAnswer): string {
  const first = decision.picks[0];
  if (!first) return "가용 모델 없음";
  const modelText = first.model ? `${first.provider}/${first.model}` : first.provider;
  const emerg = first.emergencyFallback ? " ⚠ 비상 폴백" : "";
  return `${first.name} · ${modelText}${emerg}`;
}

function decisionHint(decision: RouteAnswer): string | undefined {
  const first = decision.picks[0];
  if (!first) return decision.warnings[0];
  const summary = formatRemainingSummary(first.remaining) ?? "사용량 미확인";
  const fellBack = first.outsideRole ? " · 역할 밖 대체" : "";
  const emerg = first.emergencyFallback ? " · 모든 후보가 하한 이하라 잔여 최대 후보를 반환" : "";
  return `${summary}${fellBack}${emerg}`;
}

/** No profile has a role in it, and nobody stands in (as development does for the user's chat). */
const isUnset = (preview: PreviewSnapshot, category: Category): boolean =>
  preview.effectiveRows.every((row) => row.rule.roles[category].length === 0) &&
  ROLES.every((role) => preview.decisions[category][role].picks.length === 0);

function clockText(iso: string): string {
  const time = new Date(iso);
  return `${String(time.getHours()).padStart(2, "0")}:${String(time.getMinutes()).padStart(2, "0")} 기준`;
}

/** Who would get the work of each category and role right now. */
export function PreviewSection({ theme, preview, failed, refreshing, onRefresh }: PolicyForm & {
  failed: boolean;
  refreshing: boolean;
  onRefresh(): void;
}) {
  return (
    <SettingsSection
      title="지금 선택되는 모델"
      trailing={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="사용량 새로고침"
          disabled={refreshing}
          onPress={onRefresh}
          hitSlop={6}
          style={{ flexDirection: "row", alignItems: "center", gap: 6, opacity: refreshing ? 0.6 : 1 }}
        >
          {preview ? <Text style={mutedText(theme)}>{clockText(preview.fetchedAt)}</Text> : null}
          <Text style={{ color: theme.colors.accent, fontSize: FONT_SMALL, fontWeight: "600" }}>
            {refreshing ? "조회 중…" : "↻ 새로고침"}
          </Text>
        </Pressable>
      }
    >
      <SettingsCard>
        {CATEGORIES.flatMap((category) => preview && isUnset(preview, category) ? [
          <SettingsRow key={category} label={CATEGORY_LABEL[category]}>
            <Text style={mutedText(theme)}>역할을 지정한 모델 없음</Text>
          </SettingsRow>,
        ] : ROLES.map((role) => {
          const decision = preview?.decisions[category][role];
          const emergency = decision?.picks[0]?.emergencyFallback ?? false;
          const none = decision ? decision.picks.length === 0 : false;
          return (
            <SettingsRow key={`${category}.${role}`} label={`${CATEGORY_LABEL[category]} · ${ROLE_LABEL[role]}`} hint={decision ? decisionHint(decision) : undefined}>
              <Text
                numberOfLines={2}
                style={{
                  color: none || emergency ? theme.colors.statusDanger : theme.colors.foreground,
                  fontSize: FONT_SMALL + 1,
                  fontWeight: "600",
                  textAlign: "right",
                  flexShrink: 1,
                }}
              >
                {decision ? formatDecisionLine(decision) : failed ? "불러오지 못했습니다" : "불러오는 중…"}
              </Text>
            </SettingsRow>
          );
        }))}
      </SettingsCard>
    </SettingsSection>
  );
}
