import type { PluginTheme } from "@getpaseo/plugin";
import { Text, View } from "react-native";
import { isResting, isUsable } from "../../shared/verdict.ts";
import type { EffectiveProfileRow } from "../../shared/route.ts";
import type { SpendReport } from "../../shared/spend.ts";
import { quotaText } from "../labels.ts";
import { RestBadge, ScheduleMark } from "../schedule-badge.tsx";

/** One line per provider the employee works through. Where only some of them rest it says which; that all do is said of the employee. */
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
  const someWork = rows.some((row) => isUsable(row) && !isResting(row));
  return (
    <View style={{ gap: 3 }}>
      {rows.map((row) => {
        const low = row.verdict === "at-floor";
        const off = !isUsable(row);
        const rest = !off && someWork && isResting(row) ? row.schedule : null;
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
            {rest ? <RestBadge state={rest} theme={theme} /> : row.schedule && !off ? <ScheduleMark state={row.schedule} theme={theme} /> : null}
            <Text style={{ color: low ? theme.colors.statusDanger : theme.colors.foreground, fontSize: 12 }}>
              {quotaText(row, spend)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}
