import { SettingsCard, SettingsRow, SettingsSection } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import type { Category } from "../../shared/policy.ts";
import { CATEGORY_LABEL } from "../../shared/session-category.ts";
import { CARD_PADDING, divider, mutedText } from "./form-style.ts";
import type { PolicyForm } from "./policy-form.ts";
import { ProfileRow } from "./profile-row.tsx";
import { usePriorityOrder } from "./use-priority-order.ts";

const FALLBACK_NOTE: Record<Category, string> = {
  dev: "",
  art: " 켠 모델이 없으면 아무도 맡지 않습니다.",
  writing: " 켠 모델이 없으면 아무도 맡지 않습니다.",
  orche: " 나와 대화하는 자리와 기획입니다. 맡을 모델이 없으면 개발 탭의 모델이 이어받습니다.",
};

/** The agent profiles in the category's priority order, each with its switch and its roles there. */
export function PrioritySection({ category, onDragging, ...form }: PolicyForm & {
  category: Category;
  onDragging(dragging: boolean): void;
}) {
  const { theme, saving, preview, previewIsCurrent } = form;
  const order = usePriorityOrder(category, form, onDragging);
  return (
    <SettingsSection title={`${CATEGORY_LABEL[category]} 우선순위`}>
      <SettingsCard>
        <View style={[CARD_PADDING, divider(theme)]}>
          <Text style={mutedText(theme)}>
            {`위에서부터 하한을 통과한 첫 모델이 선택됩니다(어드바이저는 요청한 쪽과 다른 계열을 먼저 고릅니다). 순서(≡), ON/OFF, 역할은 이 탭에만 적용됩니다.${FALLBACK_NOTE[category]}`}
          </Text>
        </View>
        {preview && order.rows.length === 0 ? (
          <SettingsRow
            label="등록된 Agent Profile 없음"
            hint="Paseo Settings → Profiles에서 프로파일을 먼저 추가하세요."
          />
        ) : null}
        {order.rows.map((row, index) => (
          <ProfileRow key={row.profile.id} row={row} index={index} order={order} locked={saving || !previewIsCurrent} theme={theme} />
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}
