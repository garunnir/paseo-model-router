import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useSettings, useSubscription } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Text, View } from "react-native";
import {
  configWrittenSubscription,
  pickerModelsSubscription,
  previewRouteRpc,
  rosterSettings,
  staffRecordRpc,
} from "../shared/contracts.ts";
import { isAtFloor, isUsable } from "../shared/eligibility.ts";
import type { EffectiveProfileRow } from "../shared/route.ts";
import { EMPTY_ROSTER, type Roster } from "../shared/staff/roster.ts";
import { QUOTA_WINDOW_KINDS } from "../shared/usage.ts";
import { limitModelRows } from "./web.ts";

/** The saved roster; line names without pictures until it has loaded. */
export function useRoster(): Roster {
  const settings = useSettings(rosterSettings);
  return settings.status === "ready" ? settings.values : EMPTY_ROSTER;
}

/** Loads the profiles again when Paseo's config is written. Screens mounted together share one request. */
export function useProfileChanges() {
  const queryClient = useQueryClient();
  useSubscription(configWrittenSubscription, {}, () => {
    void queryClient.invalidateQueries({ queryKey: ["model-router", "preview"] }, { cancelRefetch: false });
  });
}

/** Same query as the router settings screen: profiles in priority order with their remaining quota. */
export function useProfileRows() {
  useProfileChanges();
  const fetchPreview = useRpc(previewRouteRpc);
  return useQuery({
    queryKey: ["model-router", "preview"],
    queryFn: () => fetchPreview({ refresh: false }),
    staleTime: 60_000,
  });
}

/** Keeps Paseo's model lists on the models the server names. Mounted with every composer. */
export function useProfileModelsOnly() {
  useSubscription(pickerModelsSubscription, {}, ({ models }) => limitModelRows(models));
}

/** Monthly regression counts, oldest month first. */
export function useMonthRecords() {
  const fetchRecord = useRpc(staffRecordRpc);
  return useQuery({
    queryKey: ["model-router", "months"],
    queryFn: () => fetchRecord({}),
    staleTime: 10 * 60_000,
  });
}

const KIND_SHORT = { fiveHour: "5시간", weekly: "주간" } as const;

export function quotaText(row: EffectiveProfileRow): string {
  if (row.providerBlocked) return "차단됨";
  if (row.providerDisabledInConfig) return "Paseo에서 꺼짐";
  if (!row.rule.enabled) return "라우터에서 꺼짐";
  const parts = QUOTA_WINDOW_KINDS.filter((kind) => row.remaining[kind] !== null).map(
    (kind) => `${KIND_SHORT[kind]} ${row.remaining[kind]}%`,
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
