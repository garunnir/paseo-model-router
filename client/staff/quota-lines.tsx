import type { PluginTheme } from "@getpaseo/plugin";
import { Text, View } from "react-native";
import { isUsable } from "../../shared/verdict.ts";
import type { EffectiveProfileRow } from "../../shared/route.ts";
import type { SpendReport } from "../../shared/spend.ts";
import { quotaText } from "../labels.ts";

/** One line per provider the employee works through. */
export function QuotaLines({
  rows,
  spend,
  theme,
  currentProvider,
}: {
  rows: readonly EffectiveProfileRow[];
  spend: SpendReport | undefined;
  theme: PluginTheme;
  currentProvider?: string | null;
}) {
  return (
    <View style={{ gap: 3 }}>
      {rows.map((row) => {
        const low = row.verdict === "at-floor";
        const off = !isUsable(row);
        const current = row.profile.provider === currentProvider;
        return (
          <View key={row.profile.id} style={{ flexDirection: "row", gap: 8, opacity: off ? 0.55 : 1 }}>
            <Text
              numberOfLines={1}
              style={{
                flex: 1,
                color: current ? theme.colors.foreground : theme.colors.foregroundMuted,
                fontWeight: current ? "600" : "400",
                fontSize: 12,
              }}
            >
              {row.profile.provider}
            </Text>
            <Text style={{ color: low ? theme.colors.statusDanger : theme.colors.foreground, fontSize: 12 }}>
              {quotaText(row, spend)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}
