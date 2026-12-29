import type { PluginTheme } from "@getpaseo/plugin";
import { Pressable, Text, View } from "react-native";
import { FONT_SMALL } from "../settings/form-style.ts";

export function TextButton({ label, theme, tone = "plain", disabled = false, onPress }: {
  label: string;
  theme: PluginTheme;
  tone?: "plain" | "quiet" | "accent" | "danger";
  disabled?: boolean;
  onPress(): void;
}) {
  const color = { plain: theme.colors.foreground, quiet: theme.colors.foregroundMuted, accent: theme.colors.accent, danger: theme.colors.statusDanger }[tone];
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      hitSlop={6}
      style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6, borderWidth: 1, borderColor: theme.colors.border, opacity: disabled ? 0.5 : 1 }}
    >
      <Text style={{ color, fontSize: FONT_SMALL, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

/** One of several, all in view. */
export function Choice<Value>({ label, options, selected, theme, onSelect }: {
  label: string;
  options: readonly { key: string; label: string; value: Value }[];
  selected: string;
  theme: PluginTheme;
  onSelect(value: Value): void;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT_SMALL, width: 56 }}>{label}</Text>
      {options.map((option) => {
        const active = option.key === selected;
        return (
          <Pressable
            key={option.key}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(option.value)}
            style={{
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: active ? theme.colors.accent : theme.colors.border,
              backgroundColor: active ? theme.colors.surface2 : "transparent",
            }}
          >
            <Text style={{ color: active ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: FONT_SMALL }}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
