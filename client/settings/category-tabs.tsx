import type { PluginTheme } from "@getpaseo/plugin";
import { Pressable, Text, View } from "react-native";
import { CATEGORIES, type Category } from "../../shared/policy.ts";
import { CATEGORY_LABEL } from "../../shared/session-category.ts";
import { FONT_BASE } from "./form-style.ts";

/** One tab per category: each has its own priorities. */
export function CategoryTabs({ selected, onSelect, theme }: {
  selected: Category;
  onSelect(category: Category): void;
  theme: PluginTheme;
}) {
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
      {CATEGORIES.map((category) => {
        const active = category === selected;
        return (
          <Pressable
            key={category}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(category)}
            style={{
              paddingHorizontal: 14,
              paddingVertical: 10,
              marginBottom: -1,
              borderBottomWidth: 2,
              borderBottomColor: active ? theme.colors.accent : "transparent",
            }}
          >
            <Text
              style={{
                color: active ? theme.colors.foreground : theme.colors.foregroundMuted,
                fontSize: FONT_BASE,
                fontWeight: active ? "600" : "400",
              }}
            >
              {CATEGORY_LABEL[category]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
