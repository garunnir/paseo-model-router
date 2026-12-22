import type { PluginTheme } from "@getpaseo/plugin";
import { Text, View } from "react-native";
import { isAtFloor, isUsable } from "../../shared/eligibility.ts";
import type { EffectiveProfileRow } from "../../shared/route.ts";
import { QUOTA_WINDOW_KINDS } from "../../shared/usage.ts";
import { KIND_LABEL } from "../labels.ts";

export function quotaText(row: EffectiveProfileRow): string {
  if (row.providerBlocked) return "차단됨";
  if (row.providerDisabledInConfig) return "Paseo에서 꺼짐";
  if (!row.rule.enabled) return "라우터에서 꺼짐";
  const parts = QUOTA_WINDOW_KINDS.filter((kind) => row.remaining[kind] !== null).map(
    (kind) => `${KIND_LABEL[kind]} ${row.remaining[kind]}%`,
  );
  return parts.length > 0 ? parts.join(" · ") : "잔여량 미확인";
}

/** One line per provider the employee works through. */
export function QuotaLines({
  rows,
  theme,
  currentProvider,
}: {
  rows: readonly EffectiveProfileRow[];
  theme: PluginTheme;
  currentProvider?: string | null;
}) {
  return (
    <View style={{ gap: 3 }}>
      {rows.map((row) => {
        const low = isAtFloor(row);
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
            <Text style={{ color: low && !off ? theme.colors.statusDanger : theme.colors.foreground, fontSize: 12 }}>
              {quotaText(row)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}
