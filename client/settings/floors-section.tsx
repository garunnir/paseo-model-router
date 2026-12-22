import { SettingsCard, SettingsSection, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import type { MidSessionSwitch, PoolThresholdOverride } from "../../shared/policy.ts";
import { BUILTIN_PROVIDERS, listQuotaPools } from "../../shared/quota-pools.ts";
import { QUOTA_WINDOW_KINDS, type QuotaWindowKind } from "../../shared/usage.ts";
import { KIND_LABEL, VERDICT_TEXT } from "../labels.ts";
import { FloorStepper } from "./floor-stepper.tsx";
import { CARD_PADDING, divider, FONT_BASE, mutedText, remainingColor } from "./form-style.ts";
import type { PolicyForm } from "./policy-form.ts";

const MID_SESSION_OPTIONS: readonly { label: string; value: MidSessionSwitch }[] = [
  { label: "같은 대화에서 자동 전환 (권장)", value: "handover" },
  { label: "아무것도 안 함", value: "off" },
];

/** The quota floors: a default per window kind, and overrides per pool. */
export function FloorsSection({ theme, values, saving, preview, save }: PolicyForm) {
  const blocked = new Set(values.blockedProviders.map((p) => p.toLowerCase()));
  const disabledInConfig = new Set(preview?.disabledProviders ?? []);
  // Active pools first; blocked and disabled pools sink to the bottom, dimmed.
  const pools = listQuotaPools(preview?.knownProviders ?? BUILTIN_PROVIDERS, values.quotaThresholdsByPool)
    .map((pool) => {
      const provider = pool.provider.toLowerCase();
      const inactive = blocked.has(provider)
        ? VERDICT_TEXT["provider-blocked"]
        : disabledInConfig.has(provider)
          ? VERDICT_TEXT["provider-disabled"]
          : undefined;
      return { pool, inactive };
    })
    .sort((a, b) => Number(a.inactive !== undefined) - Number(b.inactive !== undefined));

  /** `value === undefined` clears the override, so the pool inherits the default again. */
  const setPoolFloor = (poolKey: string, kind: QuotaWindowKind, value: number | undefined) => {
    const { [poolKey]: current, ...others } = values.quotaThresholdsByPool;
    const entry: PoolThresholdOverride = { ...current };
    if (value === undefined) delete entry[kind];
    else entry[kind] = value;
    const empty = Object.keys(entry).length === 0;
    void save({ quotaThresholdsByPool: empty ? others : { ...values.quotaThresholdsByPool, [poolKey]: entry } });
  };

  return (
    <SettingsSection title="할당량 하한">
      <SettingsCard>
        <View style={[CARD_PADDING, divider(theme)]}>
          <Text style={mutedText(theme)}>
            잔여량이 하한 이하가 되면 그 모델을 건너뜁니다. 5시간 창은 몇 시간 뒤 회복되니 낮게, 주간 창은 며칠을 막으니 여유 있게 잡는 것을 권장합니다. 모든 후보가 하한 이하이면 잔여가 가장 많은 모델을 비상 반환합니다.
          </Text>
        </View>

        <View style={[CARD_PADDING, divider(theme), { gap: 6 }]}>
          <Text style={{ color: theme.colors.foreground, fontSize: FONT_BASE, fontWeight: "600" }}>
            기본값
          </Text>
          <Text style={mutedText(theme)}>따로 지정하지 않은 모든 풀에 적용됩니다.</Text>
          {QUOTA_WINDOW_KINDS.map((kind) => (
            <FloorStepper
              key={kind}
              theme={theme}
              label={KIND_LABEL[kind]}
              floor={values.quotaThresholds[kind]}
              disabled={saving}
              onChange={(next) => void save({ quotaThresholds: { ...values.quotaThresholds, [kind]: next } })}
            />
          ))}
        </View>

        {pools.map(({ pool, inactive }, i) => {
          const override = values.quotaThresholdsByPool[pool.key] ?? {};
          const remaining = preview?.poolRemaining?.[pool.key];
          return (
            <View
              key={pool.key}
              style={[
                CARD_PADDING,
                i < pools.length - 1 ? divider(theme) : null,
                { gap: 6, opacity: inactive ? 0.55 : 1 },
              ]}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text
                  numberOfLines={1}
                  style={{ flex: 1, color: theme.colors.foreground, fontSize: FONT_BASE, fontWeight: "600" }}
                >
                  {pool.label}
                </Text>
                {inactive ? <Text style={mutedText(theme)}>{inactive}</Text> : null}
              </View>
              {QUOTA_WINDOW_KINDS.map((kind) => {
                const own = override[kind];
                const floor = own ?? values.quotaThresholds[kind];
                const rem = remaining?.[kind] ?? null;
                return (
                  <FloorStepper
                    key={kind}
                    theme={theme}
                    label={KIND_LABEL[kind]}
                    floor={floor}
                    inherited={own === undefined}
                    remaining={rem}
                    remainingColor={remainingColor(theme, rem, floor)}
                    disabled={saving}
                    onChange={(next) => setPoolFloor(pool.key, kind, next)}
                    onReset={() => setPoolFloor(pool.key, kind, undefined)}
                  />
                );
              })}
            </View>
          );
        })}
        <SettingsSelect
          label="세션 중 하한에 닿으면"
          hint="턴이 끝난 뒤 같은 대화를 다른 할당량 풀의 모델로 옮기고 이어서 하게 합니다. 서브에이전트·백그라운드·연속 세션 워커는 제외됩니다."
          value={values.midSessionSwitch}
          options={MID_SESSION_OPTIONS}
          disabled={saving}
          onValueChange={(midSessionSwitch) => void save({ midSessionSwitch })}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
