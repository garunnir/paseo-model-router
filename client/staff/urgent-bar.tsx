// The top of the roster: which quota pool is to be used up first, and the button that mobilizes it.

import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { setUrgentRpc } from "../../shared/contracts.ts";
import { listQuotaPools, quotaPoolKey } from "../../shared/quota-pools.ts";
import type { PreviewSnapshot } from "../../shared/route.ts";
import { weeklyHeadroom, weeklySurplus } from "../../shared/surplus.ts";
import { urgentRevision, type UrgentState } from "../../shared/urgent.ts";
import { QUOTA_WINDOW_KINDS } from "../../shared/usage.ts";
import { countdownText, KIND_LABEL, surplusText } from "../labels.ts";
import { LaunchButton } from "./launch-button.tsx";

/** The pools somebody works from, in the order of the settings. `ready` = one of them may get work now. */
function poolsOf(preview: PreviewSnapshot, nowMs: number) {
  return listQuotaPools(preview.knownProviders).flatMap((pool) => {
    const rows = preview.effectiveRows.filter(({ profile }) => quotaPoolKey(profile.provider, profile.model) === pool.key);
    const windows = preview.poolWindows[pool.key];
    if (rows.length === 0) return [];
    return [{ ...pool, windows, ready: rows.some((row) => row.verdict === "ok"), headroom: weeklyHeadroom(windows?.weekly, nowMs)?.headroomPct ?? -Infinity }];
  });
}

/** `urgent` as the screen shows it; `onAnswer` = the server said what holds after a press. */
export function UrgentBar({ preview, urgent, onAnswer, nowMs, theme, compact }: {
  preview: PreviewSnapshot;
  urgent: UrgentState;
  onAnswer(urgent: UrgentState): void;
  nowMs: number;
  theme: PluginTheme;
  compact: boolean;
}) {
  const toast = useToast();
  const setUrgent = useRpc(setUrgentRpc);
  const [picked, setPicked] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const pools = poolsOf(preview, nowMs);
  const active = urgent.activePoolKey;
  // Until the user picks one: the pool with the most to spare.
  const best = pools.filter((pool) => pool.ready).sort((a, b) => b.headroom - a.headroom)[0];
  const target = pools.find((pool) => pool.key === (active ?? picked)) ?? best;
  const targetLabel = target?.label ?? active ?? "";

  const press = async () => {
    setSending(true);
    try {
      const answer = await setUrgent({ activePoolKey: active === null ? (target?.key ?? null) : null, expectedRevision: urgentRevision(urgent) });
      onAnswer(answer.urgent);
      if (answer.status !== "set") toast.error(answer.reason ?? "긴급 투입을 바꾸지 못했습니다.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "긴급 투입을 바꾸지 못했습니다.");
    } finally {
      setSending(false);
    }
  };

  const muted = { color: theme.colors.foregroundMuted, fontSize: 12 } as const;
  return (
    <View
      style={{
        flexDirection: compact ? "column" : "row",
        alignItems: "center",
        gap: compact ? 14 : 24,
        padding: compact ? 14 : 18,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: active ? theme.colors.statusDanger : theme.colors.border,
        backgroundColor: theme.colors.surface1,
      }}
    >
      <View style={{ flex: compact ? undefined : 1, alignSelf: "stretch", justifyContent: "center", gap: 12, minWidth: 0 }}>
        <View style={{ gap: 4 }}>
          <Text style={{ color: active ? theme.colors.statusDanger : theme.colors.foreground, fontSize: 16, fontWeight: "700" }}>
            {active ? `긴급 투입 중 · ${targetLabel}` : "긴급 투입"}
          </Text>
          <Text style={muted}>
            {active
              ? "이 할당량 풀의 직원에게 먼저 맡깁니다. 다시 누르면 해제되고, 하한에 닿으면 저절로 해제됩니다."
              : "먼저 쓸 할당량 풀을 고르고 버튼을 누르면, 그 풀의 직원에게 일을 먼저 맡깁니다."}
          </Text>
        </View>
        <View accessibilityRole="radiogroup" accessibilityLabel="할당량 풀" style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {pools.map((pool) => {
            const selected = pool.key === target?.key;
            const surplus = weeklySurplus(pool.windows?.weekly, nowMs);
            const shown = QUOTA_WINDOW_KINDS.flatMap((kind) => pool.windows?.[kind] ?? []);
            return (
              <Pressable
                key={pool.key}
                accessibilityRole="radio"
                accessibilityState={{ selected, disabled: active !== null || !pool.ready }}
                disabled={active !== null || !pool.ready}
                onPress={() => setPicked(pool.key)}
                style={{
                  width: compact ? "100%" : 256,
                  paddingHorizontal: 12,
                  paddingVertical: 9,
                  gap: 3,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: selected ? (active ? theme.colors.statusDanger : theme.colors.accent) : theme.colors.border,
                  backgroundColor: selected ? theme.colors.surface2 : theme.colors.surface0,
                  opacity: selected || (pool.ready && active === null) ? 1 : 0.5,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 20 }}>
                  <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>{pool.label}</Text>
                  {surplus ? <SurplusChip headroomPct={surplus.headroomPct} theme={theme} /> : null}
                </View>
                {shown.length === 0 ? <Text style={muted}>사용량 미확인</Text> : null}
                {shown.map((quota) => (
                  <View key={quota.kind} style={{ flexDirection: "row", gap: 6 }}>
                    <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>{`${KIND_LABEL[quota.kind]} ${quota.remainingPct}%`}</Text>
                    <Text numberOfLines={1} style={{ ...muted, flex: 1, textAlign: "right" }}>{countdownText(quota.resetsAt, nowMs)}</Text>
                  </View>
                ))}
              </Pressable>
            );
          })}
        </View>
      </View>
      <LaunchButton
        active={active !== null}
        disabled={sending || (active === null && !target?.ready)}
        label={active ? `${targetLabel} 긴급 투입 해제` : `${targetLabel} 긴급 투입`}
        onPress={() => void press()}
      />
    </View>
  );
}

export function SurplusChip({ headroomPct, theme }: { headroomPct: number; theme: PluginTheme }) {
  return (
    <View style={{ paddingHorizontal: 7, paddingVertical: 1, borderRadius: 9, borderWidth: 1, borderColor: theme.colors.statusSuccess }}>
      <Text style={{ color: theme.colors.statusSuccess, fontSize: 11, fontWeight: "700" }}>{surplusText(headroomPct)}</Text>
    </View>
  );
}
