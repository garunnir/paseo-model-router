// The employees as cards to pick from, and the panel around them on phones.

import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginComposer } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import type { EffectiveProfileRow } from "../shared/settings.ts";
import { applyThroughComposer, isAtFloor, isUsable, profileFor, type StaffCard, staffCard, staffKey, staffKeys } from "../shared/staff.ts";
import { Portrait } from "./portrait.tsx";
import { quotaText, useProfileRows, useRoster } from "./staff-data.tsx";

/** Picks through the plugin's composer API, the only way in the phone app. It cannot move a running chat to another provider. */
export function StaffPanel({ composer, theme, onDone }: { composer: PluginComposer; theme: PluginTheme; onDone?(): void }) {
  const toast = useToast();
  const profiles = useProfileRows().data?.effectiveRows.map((row) => row.profile) ?? [];
  const { agent } = composer;
  const only = composer.context === "agent" ? agent.provider : null;
  const pick = async (row: EffectiveProfileRow) => {
    try {
      await applyThroughComposer(composer, row.profile, profiles);
      onDone?.();
    } catch (err) {
      toast.error(`다 바꾸지 못했습니다. 모델과 모드를 확인해 주세요. ${err instanceof Error ? err.message : ""}`);
    }
  };
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>누구에게 맡길까요?</Text>
      {only ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
          이 대화는 {only}에서 진행 중입니다. 흐린 직원으로 바꾸려면 모델 버튼을 누르고 「프로필」을 펼쳐 고르세요. 거기서 고른 변경이
          대기 중이면 아래에서 골라도 다음 메시지 때 그쪽으로 바뀌니, 먼저 「취소」를 누르세요.
        </Text>
      ) : null}
      <StaffCards agent={agent} currentKey={staffKey(agent.model)} stayOn={only} only={only} theme={theme} onPick={(row) => void pick(row)} onBlocked={() => toast.error("다른 제공사라 여기서는 바꿀 수 없습니다.")} />
    </View>
  );
}

export function StaffCards({ agent, currentKey, stayOn, only = null, theme, onPick, onBlocked }: {
  agent: PluginComposer["agent"];
  currentKey: string | null;
  stayOn: string | null;
  /** The one provider that can be picked; null = all. */
  only?: string | null;
  theme: PluginTheme;
  onPick(row: EffectiveProfileRow): void;
  /** Pressed a profile outside `only`. */
  onBlocked?(): void;
}) {
  const roster = useRoster();
  const preview = useProfileRows();
  const rows = preview.data?.effectiveRows ?? [];
  const runningKey = staffKey(agent.model);
  const outOfReach = (key: string) =>
    only !== null && !rows.some((row) => row.profile.provider === only && staffKey(row.profile.model) === key);
  const keys = staffKeys(roster, rows.map((row) => row.profile.model));
  if (!preview.data) {
    return (
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
        {preview.isError ? "직원 프로필을 불러오지 못했습니다." : "불러오는 중…"}
      </Text>
    );
  }
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
      {keys.sort((a, b) => Number(outOfReach(a)) - Number(outOfReach(b))).map((key) => (
        <Candidate
          key={key}
          card={staffCard(roster, key)}
          rows={rows.filter((row) => staffKey(row.profile.model) === key)}
          stayOn={stayOn}
          only={only}
          active={key === currentKey}
          activeProvider={key === currentKey && key === runningKey ? agent.provider : null}
          theme={theme}
          onPick={onPick}
          onBlocked={onBlocked}
        />
      ))}
    </View>
  );
}

/** Pressing the card uses the best profile; an employee with several providers also lists them one by one. */
function Candidate({ card, rows, stayOn, only, active, activeProvider, theme, onPick, onBlocked }: {
  card: StaffCard;
  rows: readonly EffectiveProfileRow[];
  stayOn: string | null;
  only: string | null;
  active: boolean;
  /** Null while a switch waits for the next message. */
  activeProvider: string | null;
  theme: PluginTheme;
  onPick(row: EffectiveProfileRow): void;
  onBlocked?(): void;
}) {
  const usable = rows.filter(isUsable);
  const reachable = (row: EffectiveProfileRow) => only === null || row.profile.provider === only;
  const best = profileFor(rows.filter(reachable), stayOn);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${card.name}에게 맡기기`}
      disabled={usable.length === 0}
      onPress={() => (best ? onPick(best) : onBlocked?.())}
      style={{
        width: 220,
        flexGrow: 1,
        padding: 10,
        gap: 8,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: active ? theme.colors.accent : theme.colors.border,
        backgroundColor: theme.colors.surface1,
        opacity: best ? 1 : 0.5,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Portrait face={card} size={56} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "700" }}>
            {card.name}
          </Text>
          <Text numberOfLines={2} style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
            {card.specialty || card.modelLabel}
          </Text>
        </View>
      </View>
      {usable.length === 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>쓸 수 있는 프로필 없음</Text>
      ) : null}
      {usable.map((row) => (
        <Pressable
          key={row.profile.id}
          accessibilityRole="button"
          accessibilityLabel={`${card.name}, ${row.profile.name} 프로필로 맡기기`}
          // Never `disabled`: on native the card behind would take the press and apply another profile.
          onPress={() => (reachable(row) ? onPick(row) : onBlocked?.())}
          style={{ flexDirection: "row", gap: 8, opacity: best && !reachable(row) ? 0.5 : 1 }}
        >
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              fontSize: 12,
              fontWeight: row === best ? "700" : "400",
              color: row === best ? theme.colors.foreground : theme.colors.foregroundMuted,
            }}
          >
            {row.profile.provider === activeProvider ? "✓ " : ""}
            {row.profile.provider}
          </Text>
          <Text style={{ fontSize: 12, color: isAtFloor(row) ? theme.colors.statusDanger : theme.colors.foreground }}>
            {quotaText(row)}
          </Text>
        </Pressable>
      ))}
    </Pressable>
  );
}
