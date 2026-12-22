import { SettingsCard, SettingsRow, SettingsSection } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { CARD_PADDING, divider, mutedText } from "./form-style.ts";
import type { PolicyForm } from "./policy-form.ts";
import { ProfileRow } from "./profile-row.tsx";
import { usePriorityOrder } from "./use-priority-order.ts";

/** The agent profiles in priority order, each with its switch and its roles. */
export function PrioritySection({ onDragging, ...form }: PolicyForm & { onDragging(dragging: boolean): void }) {
  const { theme, saving, preview } = form;
  const order = usePriorityOrder(form, onDragging);
  return (
    <SettingsSection title="우선순위">
      <SettingsCard>
        <View style={[CARD_PADDING, divider(theme)]}>
          <Text style={mutedText(theme)}>
            위에서부터 하한을 통과한 첫 모델이 선택됩니다. ≡ 를 끌어 순서를 바꾸고, 역할 칩으로 쓰임새를 지정하세요. 오케스트레이터는 나와 대화하는 자리이며, 그 칩만 켠 모델은 다른 에이전트에게 배정되지 않습니다.
          </Text>
        </View>
        {preview && preview.effectiveRows.length === 0 ? (
          <SettingsRow
            label="등록된 Agent Profile 없음"
            hint="Paseo Settings → Profiles에서 프로파일을 먼저 추가하세요."
          />
        ) : null}
        {order.rows.map((row, index) => (
          <ProfileRow key={row.profile.id} row={row} index={index} order={order} saving={saving} theme={theme} />
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}
