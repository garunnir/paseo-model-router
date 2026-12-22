// The staff roster: one card per employee with its portrait, nickname, role, quota and current work.

import type { PluginTheme } from "@getpaseo/plugin";
import { type AgentRef, type PluginScreenProps, useAgent, useAgents, useSettings } from "@getpaseo/plugin/client";
import { Loading, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { rosterSettings } from "../shared/contracts.ts";
import { isUsable } from "../shared/eligibility.ts";
import type { ProfileRole } from "../shared/policy.ts";
import type { EffectiveProfileRow } from "../shared/route.ts";
import { monthLabel, type MonthRecord, scoreLine, winnerOf } from "../shared/staff/award.ts";
import { type StaffMember, StaffMemberSchema } from "../shared/staff/roster.ts";
import { staffCard, type StaffCard, staffKeys } from "../shared/staff/staff-card.ts";
import { staffKey } from "../shared/staff/staff-key.ts";
import { Portrait } from "./portrait.tsx";
import { QuotaLines, useMonthRecords, useProfileRows } from "./staff-data.tsx";
import { canPickPicture, pickPortrait } from "./web.ts";

const ROLE_LABEL: Record<ProfileRole, string> = { primary: "기본", light: "경량", advisor: "어드바이저", orchestrator: "오케스트레이터" };
const MAX_WORK_LINES = 4;
/** The running month, and the one before it until the 8th closes it. */
const SHOWN_MONTHS = 2;

export function RosterScreen({ theme, layout, host, navigation }: PluginScreenProps) {
  const settings = useSettings(rosterSettings);
  const preview = useProfileRows();
  const record = useMonthRecords();
  const toast = useToast();
  const working = useAgents({
    hosts: [host.id],
    where: (agent) => !agent.background && agent.status === "running" && staffKey(agent.model) !== null,
    orderBy: ["lastActivityAt", "desc"],
    groupBy: (agent) => staffKey(agent.model) ?? [],
  });

  // Edits run one at a time against the newest document. A stale revision (second client, picture chosen
  // minutes after the press) is refused by the host, so reload and apply the same edit again.
  const latest = useRef(settings);
  latest.current = settings;
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const applyEdit = async (key: string, patch: Partial<StaffMember>): Promise<boolean> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = latest.current;
      if (current.status === "ready") {
        const { staff } = current.values;
        const nickname = patch.nickname?.trim().toLowerCase();
        const taken =
          nickname &&
          staffKeys(current.values, (preview.data?.effectiveRows ?? []).map((row) => row.profile.model))
            .filter((other) => other !== key)
            .map((other) => staffCard(current.values, other))
            .some((card) => [card.nickname, card.name].some((name) => name.toLowerCase() === nickname));
        if (taken) {
          toast.error(`'${patch.nickname?.trim()}'은(는) 다른 직원이 쓰는 이름입니다.`);
          return false;
        }
        const member = StaffMemberSchema.parse({ ...staff[key], ...patch });
        if (await current.save({ staff: { ...staff, [key]: member } }, current.revision)) return true;
      }
      await current.reload();
      // Let the reloaded document render into `latest`.
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    toast.error("저장하지 못했습니다. 다시 시도해 주세요.");
    return false;
  };

  const update = (key: string, patch: Partial<StaffMember>): Promise<boolean> => {
    const result = queue.current.then(() => applyEdit(key, patch));
    queue.current = result.catch(() => undefined);
    return result;
  };

  const page = { flex: 1, backgroundColor: theme.colors.surface0 } as const;
  if (settings.status === "loading" || preview.isPending) {
    return (
      <View style={page}>
        <Loading />
      </View>
    );
  }
  if (settings.status !== "ready") {
    return (
      <View style={[page, { padding: 24 }]}>
        <Text style={{ color: theme.colors.statusDanger }}>직원 명부를 불러오지 못했습니다: {settings.error}</Text>
      </View>
    );
  }

  const roster = settings.values;
  const rows = preview.data?.effectiveRows ?? [];
  const cards = staffKeys(roster, rows.map((row) => row.profile.model)).map((key) => staffCard(roster, key));

  const months = record.data?.months ?? [];
  const awards = months
    .map((month) => ({ month: month.month, winner: winnerOf(month) }))
    .filter((award) => award.winner !== null)
    .map((award) => ({ month: award.month, key: award.winner!.key, name: staffCard(roster, award.winner!.key).name }))
    .reverse();
  // The badge is for the last closed month only: a month nobody won leaves everyone without one.
  const lastClosed = months.findLast((month) => month.final)?.month;
  const unreadable = record.data?.unreadable ?? [];
  const maybeNewer = unreadable.some((name) => !lastClosed || name.slice(0, 7) > lastClosed);
  const latestAward = maybeNewer ? undefined : awards.find((award) => award.month === lastClosed);
  const withGaps = months.filter((month) => month.gaps.length > 0);

  return (
    <ScrollView style={page} contentContainerStyle={{ padding: layout.compact ? 14 : 24, gap: 16 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
        {canPickPicture
          ? "사진을 누르면 이미지를 올릴 수 있고, 별명과 특기는 눌러서 바로 고칩니다."
          : "별명과 특기는 눌러서 고칩니다. 사진은 데스크톱 앱에서 올릴 수 있습니다."}
      </Text>
      {preview.isError ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>할당량을 불러오지 못했습니다.</Text>
      ) : null}
      {record.isError ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>이달의 직원 기록을 불러오지 못했습니다.</Text>
      ) : null}
      {unreadable.length > 0 ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{`읽지 못한 월 기록: ${unreadable.join(", ")}`}</Text>
      ) : null}
      {withGaps.map((month) => (
        <Text key={month.month} style={{ color: theme.colors.statusDanger, fontSize: 13 }}>
          {`${monthLabel(month.month)} 기록 누락 ${month.gaps.length}건, 확정 보류: ${month.gaps.slice(0, 3).join(" · ")}`}
        </Text>
      ))}
      {awards.length > 0 ? (
        <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>
          {`🏆 이달의 직원 — ${awards.map((award) => `${monthLabel(award.month)} ${award.name}`).join(" · ")}`}
        </Text>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14 }}>
        {cards.map((card) => (
          <StaffCardView
            key={card.key}
            card={card}
            theme={theme}
            compact={layout.compact}
            months={months.slice(-SHOWN_MONTHS)}
            award={latestAward?.key === card.key ? latestAward.month : null}
            rows={rows.filter((row) => staffKey(row.profile.model) === card.key)}
            work={working.find((group) => group.key === card.key)?.items ?? []}
            onUpdate={(patch) => update(card.key, patch)}
            onOpenAgent={navigation ? (agentId) => navigation.openAgent({ agentId }) : null}
          />
        ))}
      </View>
    </ScrollView>
  );
}

function StaffCardView({ card, theme, compact, months, award, rows, work, onUpdate, onOpenAgent }: {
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

/** Saves on Enter or when focus leaves; without a draft it shows the saved value, so a rejected one falls back to it. */
function EditableText({ value, placeholder, label, maxLength, theme, size, onSave }: {
  value: string;
  placeholder: string;
  label: string;
  maxLength: number;
  theme: PluginTheme;
  size: number;
  onSave(value: string): Promise<unknown>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);

  const commit = async () => {
    setFocused(false);
    if (draft === null) return;
    if (draft.trim() !== value) await onSave(draft.trim());
    // Text typed while this was saving is a newer draft and stays.
    setDraft((current) => (current === draft ? null : current));
  };

  return (
    <TextInput
      accessibilityLabel={label}
      value={draft ?? value}
      placeholder={placeholder}
      placeholderTextColor={theme.colors.foregroundMuted}
      maxLength={maxLength}
      onChangeText={setDraft}
      onFocus={() => setFocused(true)}
      onBlur={() => void commit()}
      submitBehavior="blurAndSubmit"
      style={{
        color: theme.colors.foreground,
        fontSize: size,
        fontWeight: size > 14 ? "700" : "400",
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: focused ? theme.colors.accent : theme.colors.border,
        backgroundColor: theme.colors.surface0,
      }}
    />
  );
}
