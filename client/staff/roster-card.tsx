// One employee on the roster: portrait, nickname, role, quota and current work.

import type { PluginTheme } from "@getpaseo/plugin";
import { type AgentRef, useAgent } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { EffectiveProfileRow } from "../../shared/route.ts";
import type { SpendReport } from "../../shared/spend.ts";
import { monthLabel, type MonthRecord, scoreLine } from "../../shared/staff/award.ts";
import type { StaffMember } from "../../shared/staff/roster.ts";
import type { StaffCard } from "../../shared/staff/staff-card.ts";
import { PORTRAIT_SLOTS, type PortraitSlot, slotFor, type StaffState } from "../../shared/staff/staff-state.ts";
import { restOf } from "../../shared/verdict.ts";
import { countdownText } from "../labels.ts";
import { RestBadge } from "../schedule-badge.tsx";
import { canPickPicture, pickPortrait } from "../web/portrait-file.ts";
import { EditableText } from "./editable-text.tsx";
import { Portrait } from "./portrait.tsx";
import { QuotaLines } from "./quota-lines.tsx";
import { SurplusChip } from "./urgent-bar.tsx";

const MAX_WORK_LINES = 4;

const SLOT_LABEL: Record<PortraitSlot, string> = { portrait: "기본", restingPortrait: "쉬는 중", busyPortrait: "일하는 중", urgentPortrait: "긴급", inactivePortrait: "비활성화" };
const STATE_LABEL: Record<StaffState["kind"], string> = { urgent: "긴급 · 비상 투입", working: "일하는 중", inactive: "비활성화", resting: "쉬는 중", plain: "기본" };

export function StaffCardView({ card, state, nowMs, theme, compact, editing, months, award, rows, spend, roles, work, onUpdate, onOpenAgent }: {
  card: StaffCard;
  state: StaffState;
  nowMs: number;
  theme: PluginTheme;
  compact: boolean;
  /** Whether the pictures, the nickname and the specialty can be changed; otherwise the card only shows. */
  editing: boolean;
  months: readonly MonthRecord[];
  /** The month this employee won, when it is the latest award. */
  award: string | null;
  rows: readonly EffectiveProfileRow[];
  spend: SpendReport | undefined;
  /** What the router asks them for; empty = nothing. */
  roles: string;
  work: readonly AgentRef[];
  onUpdate(patch: Partial<StaffMember>): Promise<boolean>;
  onOpenAgent: ((agentId: string) => void) | null;
}) {
  const toast = useToast();
  const [uploading, setUploading] = useState(false);
  /** Null = the picture goes by what the employee is doing. */
  const [viewed, setViewed] = useState<PortraitSlot | null>(null);
  useEffect(() => {
    if (!editing) setViewed(null);
  }, [editing]);
  // The picture that is seen is the one that is changed or taken away.
  const slot = (editing ? viewed : null) ?? slotFor(card, state.kind);
  const urgent = state.kind === "urgent";
  const rest = restOf(rows);
  const stateColor = { urgent: theme.colors.statusDanger, working: theme.colors.foreground, inactive: theme.colors.foregroundMuted, resting: theme.colors.statusSuccess, plain: theme.colors.foregroundMuted }[state.kind];
  const muted = { color: theme.colors.foregroundMuted, fontSize: 12 } as const;
  /** Lines the plain texts up with the text inside the fields. */
  const inset = { paddingHorizontal: editing ? 8 : 0 };

  const upload = async () => {
    setUploading(true);
    try {
      const picture = await pickPortrait();
      if (picture) await onUpdate({ [slot]: picture });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "사진을 올리지 못했습니다.");
    } finally {
      setUploading(false);
    }
  };

  const picture = (
    <>
      <Portrait face={{ ...card, portrait: card[slot] }} size={112} />
      {award ? (
        <View
          accessibilityLabel={`${monthLabel(award)} 이달의 직원`}
          style={{
            position: "absolute",
            top: -6,
            right: -6,
            paddingHorizontal: 7,
            paddingVertical: 3,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface0,
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "700" }}>{`🏆 ${Number(award.slice(5))}월`}</Text>
        </View>
      ) : null}
    </>
  );

  return (
    <View
      style={{
        width: compact ? "100%" : 320,
        padding: 14,
        gap: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: urgent ? theme.colors.statusDanger : theme.colors.border,
        backgroundColor: theme.colors.surface1,
        overflow: "hidden",
      }}
    >
      {urgent ? <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: theme.colors.statusDanger, opacity: 0.1 }} /> : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 20 }}>
        <Text style={{ color: stateColor, fontSize: 12, fontWeight: "700" }}>{`${urgent ? "🚨 " : ""}${STATE_LABEL[state.kind]}`}</Text>
        {state.kind === "resting" ? (
          <>
            <SurplusChip headroomPct={state.surplus.headroomPct} theme={theme} />
            <Text numberOfLines={1} style={{ ...muted, flex: 1, textAlign: "right" }}>{countdownText(state.surplus.resetsAt, nowMs)}</Text>
          </>
        ) : null}
        {rest ? <RestBadge state={rest} theme={theme} /> : null}
      </View>
      {editing ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={`${card.name} 사진`} style={{ flexDirection: "row", flexWrap: "wrap", borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border, overflow: "hidden" }}>
          {[null, ...PORTRAIT_SLOTS].map((option) => (
            <Pressable
              key={option ?? "auto"}
              accessibilityRole="radio"
              accessibilityState={{ selected: viewed === option }}
              onPress={() => setViewed(option)}
              style={{ flexGrow: 1, alignItems: "center", paddingVertical: 5, backgroundColor: viewed === option ? theme.colors.surface2 : "transparent" }}
            >
              <Text style={{ color: viewed === option ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: 12, fontWeight: viewed === option ? "600" : "400" }}>
                {option ? SLOT_LABEL[option] : "자동"}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={{ flexDirection: "row", gap: 14 }}>
        <View style={{ gap: 6, alignItems: "center" }}>
          {editing ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${card.name} ${SLOT_LABEL[slot]} 사진 올리기`}
                disabled={!canPickPicture || uploading}
                onPress={() => void upload()}
                style={{ opacity: uploading ? 0.5 : 1 }}
              >
                {picture}
              </Pressable>
              {card[slot] ? (
                <Pressable accessibilityRole="button" hitSlop={6} onPress={() => void onUpdate({ [slot]: null })}>
                  <Text style={muted}>사진 지우기</Text>
                </Pressable>
              ) : canPickPicture ? (
                <Text style={muted}>눌러서 사진 추가</Text>
              ) : (
                <Text style={muted}>사진 없음</Text>
              )}
            </>
          ) : (
            <View>{picture}</View>
          )}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          {editing ? (
            <EditableText
              value={card.nickname}
              placeholder="별명 짓기"
              label={`${card.modelLabel} 별명`}
              maxLength={24}
              theme={theme}
              size={17}
              onSave={(nickname) => onUpdate({ nickname })}
            />
          ) : (
            <Text style={{ color: theme.colors.foreground, fontSize: 17, fontWeight: "700" }}>{card.name}</Text>
          )}
          <Text style={{ ...muted, ...inset }}>{card.modelLabel}</Text>
          {editing ? (
            <EditableText
              value={card.specialty}
              placeholder="특기 적기"
              label={`${card.name} 특기`}
              maxLength={80}
              theme={theme}
              size={13}
              onSave={(specialty) => onUpdate({ specialty })}
            />
          ) : card.specialty ? (
            <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{card.specialty}</Text>
          ) : null}
          <Text style={{ ...muted, ...inset }}>
            {roles ? `자동 배정: ${roles}` : "자동 배정 안 함"}
          </Text>
        </View>
      </View>
      {months.map((month) => {
        const line = scoreLine(month, card.key);
        return line ? <Text key={month.month} style={muted}>{line}</Text> : null;
      })}
      {rows.length > 0 ? <QuotaLines rows={rows} spend={spend} theme={theme} /> : <Text style={muted}>등록된 프로필 없음</Text>}
      <View style={{ gap: 4 }}>
        {work.length === 0 ? <Text style={muted}>지금 하는 일 없음</Text> : null}
        {work.slice(0, MAX_WORK_LINES).map((ref) => (
          <WorkLine key={ref.key} agent={ref} theme={theme} onOpen={onOpenAgent} />
        ))}
        {work.length > MAX_WORK_LINES ? <Text style={muted}>외 {work.length - MAX_WORK_LINES}건</Text> : null}
      </View>
    </View>
  );
}

function WorkLine({ agent, theme, onOpen }: { agent: AgentRef; theme: PluginTheme; onOpen: ((agentId: string) => void) | null }) {
  const title = useAgent(agent, (snapshot) => snapshot.title);
  return (
    <Pressable accessibilityRole="link" disabled={!onOpen} onPress={() => onOpen?.(agent.id)}>
      <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 12 }}>
        <Text style={{ color: theme.colors.statusSuccess }}>● </Text>
        {title ?? "제목 없는 작업"}
      </Text>
    </Pressable>
  );
}
