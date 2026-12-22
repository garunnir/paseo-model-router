import { SettingsCard, SettingsSection, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import type { UnknownUsagePolicy } from "../../shared/policy.ts";
import { BUILTIN_PROVIDERS } from "../../shared/quota-pools.ts";
import type { PolicyForm } from "./policy-form.ts";

const UNKNOWN_USAGE_OPTIONS: readonly { label: string; value: UnknownUsagePolicy }[] = [
  { label: "건너뛰기 (안전 · 사용량 확인된 모델 우선)", value: "skip" },
  { label: "허용 (API 종량제·미지원 프로바이더 포함)", value: "allow" },
];

/** Which providers and models may be used at all. */
export function ProvidersSection({ values, saving, preview, save }: PolicyForm) {
  const blocked = new Set(values.blockedProviders.map((p) => p.toLowerCase()));
  const disabledInConfig = new Set(preview?.disabledProviders ?? []);
  const setBlocked = (provider: string, on: boolean) => {
    const next = new Set(blocked);
    if (on) next.add(provider.toLowerCase());
    else next.delete(provider.toLowerCase());
    void save({ blockedProviders: [...next].sort() });
  };
  return (
    <SettingsSection title="프로바이더">
      <SettingsCard>
        <SettingsSwitch
          label="선택창에 프로필 모델만 표시"
          hint="프로필이 바뀌면 목록도 따라갑니다. 프로바이더 설정에는 모든 모델이 나오고, 프로필 편집 화면에서는 「모든 모델」 줄이나 검색으로 찾습니다. 휴대폰 앱에서는 나머지 모델이 「모든 모델」 줄로 접힙니다."
          value={values.profileModelsOnly}
          disabled={saving}
          onValueChange={(profileModelsOnly) => void save({ profileModelsOnly })}
        />
        {(preview?.knownProviders ?? BUILTIN_PROVIDERS).map((provId) => {
          const isBlocked = blocked.has(provId.toLowerCase());
          const off = disabledInConfig.has(provId.toLowerCase());
          return (
            <SettingsSwitch
              key={provId}
              label={`${provId} 차단`}
              hint={
                isBlocked
                  ? "라우팅에서 제외되고 이 프로바이더로의 에이전트 생성도 막힙니다."
                  : off
                    ? "Paseo config.json에서 비활성화됨"
                    : undefined
              }
              value={isBlocked}
              disabled={saving}
              onValueChange={(next) => setBlocked(provId, next)}
            />
          );
        })}
        <SettingsSelect
          label="사용량을 알 수 없을 때"
          hint="usage API가 없는 프로바이더(API 종량제, OpenCode 등)를 후보로 둘지 정합니다."
          value={values.unknownUsagePolicy}
          options={UNKNOWN_USAGE_OPTIONS}
          disabled={saving}
          onValueChange={(unknownUsagePolicy) => void save({ unknownUsagePolicy })}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
