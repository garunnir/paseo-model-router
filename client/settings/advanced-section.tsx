import { SettingsAction, SettingsCard, SettingsSection, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import type { GuardMode } from "../../shared/policy.ts";
import type { PolicyForm } from "./policy-form.ts";

const GUARD_MODE_OPTIONS: readonly { label: string; value: GuardMode }[] = [
  { label: "금지 프로바이더만 차단 (권장)", value: "block-only" },
  { label: "한도 미달 시 자동 폴백", value: "auto-fallback" },
];

/** What the plugin does to other sessions, and the way back to the defaults. */
export function AdvancedSection({ values, saving, save, onReset }: PolicyForm & { onReset(): void }) {
  return (
    <SettingsSection title="고급">
      <SettingsCard>
        <SettingsSelect
          label="에이전트 생성 가드"
          hint="차단 프로바이더는 항상 막습니다. 자동 폴백을 고르면 하한 이하 모델로 생성할 때 다음 순위로 바꿔 줍니다."
          value={values.createGuardMode}
          options={GUARD_MODE_OPTIONS}
          disabled={saving}
          onValueChange={(createGuardMode) => void save({ createGuardMode })}
        />
        <SettingsSwitch
          label="에이전트 툴 주입"
          hint="모든 에이전트에 모델 조회 툴(pick_model)을, 직접 대화하는 채팅에는 지시를 기억·삭제하는 툴(remember_instruction, forget_instruction)과 작업 개요를 쓰는 툴(work_page)도 제공합니다."
          value={values.injectAgentTool}
          disabled={saving}
          onValueChange={(injectAgentTool) => void save({ injectAgentTool })}
        />
        <SettingsSwitch
          label="pick_model 안내 프롬프트 주입"
          hint="에이전트가 모델을 임의로 고르지 않도록 한 줄 지침을 붙입니다."
          value={values.injectSystemPromptHint}
          disabled={saving}
          onValueChange={(injectSystemPromptHint) => void save({ injectSystemPromptHint })}
        />
        <SettingsAction
          label="기본값으로 되돌리기"
          hint="우선순위·하한·차단 목록을 포함한 모든 설정을 초기화합니다."
          actionLabel="초기화"
          disabled={saving}
          onPress={onReset}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
