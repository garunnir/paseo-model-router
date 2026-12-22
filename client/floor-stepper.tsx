import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Pressable, Text, View } from "react-native";

/** Floor ladder the steppers walk through (remaining % at or below which a pool is skipped). */
export const FLOOR_STEPS = [0, 3, 5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90] as const;

export function stepFloor(value: number, dir: 1 | -1): number {
  if (dir > 0) return FLOOR_STEPS.find((s) => s > value) ?? value;
  return [...FLOOR_STEPS].reverse().find((s) => s < value) ?? value;
}

export interface FloorStepperProps {
  theme: PluginSurfaceProps["theme"];
  label: string;
  floor: number;
  /** True when the pool has no own value and shows the global default. */
  inherited?: boolean;
  /** Current remaining %; undefined hides the column (global row), null = no window of this kind. */
  remaining?: number | null;
  remainingColor?: string;
  disabled: boolean;
  onChange: (next: number) => void;
  onReset?: () => void;
}

/** One "label · remaining · [−] floor [+] ↺" line; walks FLOOR_STEPS so values stay on a sane ladder. */
export function FloorStepper({
  theme,
  label,
  floor,
  inherited = false,
  remaining,
  remainingColor,
  disabled,
  onChange,
  onReset,
}: FloorStepperProps) {
  const fontSm = 12;
  const down = stepFloor(floor, -1);
  const up = stepFloor(floor, 1);
  const button = (text: string, next: number, a11y: string) => {
    const off = disabled || next === floor;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={a11y}
        disabled={off}
        hitSlop={4}
        onPress={() => onChange(next)}
        style={{
          width: 28,
          height: 28,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
          alignItems: "center",
          justifyContent: "center",
          opacity: off ? 0.4 : 1,
        }}
      >
        <Text style={{ color: theme.colors.foreground, fontSize: fontSm + 2, fontWeight: "600" }}>
          {text}
        </Text>
      </Pressable>
    );
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Text style={{ width: 44, color: theme.colors.foregroundMuted, fontSize: fontSm }}>
        {label}
      </Text>
      {remaining !== undefined ? (
        <Text
          style={{
            width: 72,
            color:
              remaining === null
                ? theme.colors.foregroundMuted
                : (remainingColor ?? theme.colors.foreground),
            fontSize: fontSm,
            fontWeight: remaining === null ? "400" : "600",
          }}
        >
          {remaining === null ? "창 없음" : `잔여 ${remaining}%`}
        </Text>
      ) : null}
      <View style={{ flex: 1 }} />
      {button("−", down, `${label} 하한 낮추기`)}
      <Text
        accessibilityLabel={`${label} 하한 ${floor}%${inherited ? ", 기본값 사용 중" : ""}`}
        style={{
          minWidth: 64,
          textAlign: "center",
          color: inherited ? theme.colors.foregroundMuted : theme.colors.foreground,
          fontSize: fontSm,
          fontWeight: inherited ? "400" : "700",
        }}
      >
        {inherited ? `기본 ${floor}%` : `≤ ${floor}%`}
      </Text>
      {button("+", up, `${label} 하한 높이기`)}
      {onReset ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label} 하한을 기본값으로`}
          disabled={disabled || inherited}
          hitSlop={4}
          onPress={onReset}
          style={{ width: 24, alignItems: "center", opacity: inherited ? 0 : 1 }}
        >
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSm + 2 }}>↺</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
