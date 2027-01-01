// The employees as cards to pick from.

import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginComposer } from "@getpaseo/plugin/client";
import { Pressable, Text, View } from "react-native";
import { isResting, isUsable, profileFor } from "../../shared/verdict.ts";
import type { EffectiveProfileRow } from "../../shared/route.ts";
import type { SpendReport } from "../../shared/spend.ts";
import { staffCard, type StaffCard, staffKeys } from "../../shared/staff/staff-card.ts";
import { staffKey } from "../../shared/staff/staff-key.ts";
import { quotaText } from "../labels.ts";
import { restText } from "../schedule-text.ts";
import { useProfileRows, useRoster, useSpend } from "../profile-queries.ts";
import { Portrait } from "./portrait.tsx";

export function StaffCards({ agent, currentKey, stayOn, theme, onPick }: {
  agent: PluginComposer["agent"];
  currentKey: string | null;
  stayOn: string | null;
  theme: PluginTheme;
  onPick(row: EffectiveProfileRow): void;
}) {
  const roster = useRoster();
  const preview = useProfileRows();
  const spend = useSpend().data;
  // A card is pressed to hand work over: only rows of the policy as saved now. Those of the policy before, or kept
  // after a failed read, may offer a profile that has been switched off since.
  const rows = preview.current?.effectiveRows ?? [];
  const runningKey = staffKey(agent.model);
  if (!preview.current) {
    return (
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
        {preview.failed ? "직원 프로필을 불러오지 못했습니다." : "불러오는 중…"}
      </Text>
    );
  }
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
      {staffKeys(roster, rows.map((row) => row.profile.model)).map((key) => (
        <Candidate
          key={key}
          card={staffCard(roster, key)}
          rows={rows.filter((row) => staffKey(row.profile.model) === key)}
          spend={spend}
          stayOn={stayOn}
          active={key === currentKey}
          activeProvider={key === currentKey && key === runningKey ? agent.provider : null}
          theme={theme}
          onPick={onPick}
        />
      ))}
    </View>
  );
}

/** Pressing the card uses the best profile; an employee with several providers also lists them one by one. */
function Candidate({ card, rows, spend, stayOn, active, activeProvider, theme, onPick }: {
  card: StaffCard;
  rows: readonly EffectiveProfileRow[];
  spend: SpendReport | undefined;
  stayOn: string | null;
  active: boolean;
  /** Null while a switch waits for the next message. */
  activeProvider: string | null;
  theme: PluginTheme;
  onPick(row: EffectiveProfileRow): void;
}) {
  const usable = rows.filter(isUsable);
  const best = profileFor(rows, stayOn);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${card.name}에게 맡기기`}
      disabled={!best}
      onPress={() => best && onPick(best)}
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
          onPress={() => onPick(row)}
          style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 8 }}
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
          <Text style={{ fontSize: 12, color: row.verdict === "at-floor" ? theme.colors.statusDanger : theme.colors.foreground }}>
            {quotaText(row, spend)}
          </Text>
          {row.schedule && isResting(row) ? (
            <Text style={{ width: "100%", fontSize: 12, color: theme.colors.statusWarning }}>{restText(row.schedule, Date.now())}</Text>
          ) : null}
        </Pressable>
      ))}
    </Pressable>
  );
}
