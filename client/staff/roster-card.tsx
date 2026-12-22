// One employee on the roster: portrait, nickname, role, quota and current work.

import type { PluginTheme } from "@getpaseo/plugin";
import { type AgentRef, useAgent } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { isUsable } from "../../shared/eligibility.ts";
import type { EffectiveProfileRow } from "../../shared/route.ts";
import { monthLabel, type MonthRecord, scoreLine } from "../../shared/staff/award.ts";
import type { StaffMember } from "../../shared/staff/roster.ts";
import type { StaffCard } from "../../shared/staff/staff-card.ts";
import { ROLE_LABEL } from "../labels.ts";
import { canPickPicture, pickPortrait } from "../web/portrait-file.ts";
import { EditableText } from "./editable-text.tsx";
import { Portrait } from "./portrait.tsx";
import { QuotaLines } from "./quota-lines.tsx";

const MAX_WORK_LINES = 4;

export function StaffCardView({ card, theme, compact, months, award, rows, work, onUpdate, onOpenAgent }: {
  card: StaffCard;
  theme: PluginTheme;
  compact: boolean;
  months: readonly MonthRecord[];
  /** The month this employee won, when it is the latest award. */
  award: string | null;
  rows: readonly EffectiveProfileRow[];
  work: readonly AgentRef[];
  onUpdate(patch: Partial<StaffMember>): Promise<boolean>;
  onOpenAgent: ((agentId: string) => void) | null;
}) {
  const toast = useToast();
  const [uploading, setUploading] = useState(false);
  const muted = { color: theme.colors.foregroundMuted, fontSize: 12 } as const;
  const roles = [...new Set(rows.filter(isUsable).flatMap((row) => row.rule.roles))];
  /** The orchestrator role is the user's own chat, not work handed out. */
  const handedOut = roles.filter((role) => role !== "orchestrator");

  const upload = async () => {
    setUploading(true);
    try {
      const portrait = await pickPortrait();
      if (portrait) await onUpdate({ portrait });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "사진을 올리지 못했습니다.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <View
      style={{
        width: compact ? "100%" : 320,
        padding: 14,
        gap: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      }}
    >
      <View style={{ flexDirection: "row", gap: 14 }}>
        <View style={{ gap: 6, alignItems: "center" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${card.name} 사진 올리기`}
            disabled={!canPickPicture || uploading}
            onPress={() => void upload()}
            style={{ opacity: uploading ? 0.5 : 1 }}
          >
            <Portrait face={card} size={112} />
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
          </Pressable>
          {card.portrait ? (
            <Pressable accessibilityRole="button" hitSlop={6} onPress={() => void onUpdate({ portrait: null })}>
              <Text style={muted}>사진 지우기</Text>
            </Pressable>
          ) : canPickPicture ? (
            <Text style={muted}>눌러서 사진 추가</Text>
          ) : null}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <EditableText
            value={card.nickname}
            placeholder="별명 짓기"
            label={`${card.modelLabel} 별명`}
            maxLength={24}
            theme={theme}
            size={17}
            onSave={(nickname) => onUpdate({ nickname })}
          />
          <Text style={{ ...muted, paddingHorizontal: 8 }}>{card.modelLabel}</Text>
          <EditableText
            value={card.specialty}
            placeholder="특기 적기"
            label={`${card.name} 특기`}
            maxLength={80}
            theme={theme}
            size={13}
            onSave={(specialty) => onUpdate({ specialty })}
          />
          <Text style={{ ...muted, paddingHorizontal: 8 }}>
            {roles.includes("orchestrator") ? `${ROLE_LABEL.orchestrator} · ` : ""}
            {handedOut.length > 0 ? `자동 배정: ${handedOut.map((role) => ROLE_LABEL[role]).join(" · ")}` : "자동 배정 안 함"}
          </Text>
        </View>
      </View>
      {months.map((month) => {
        const line = scoreLine(month, card.key);
        return line ? <Text key={month.month} style={muted}>{line}</Text> : null;
      })}
      {rows.length > 0 ? <QuotaLines rows={rows} theme={theme} /> : <Text style={muted}>등록된 프로필 없음</Text>}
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
