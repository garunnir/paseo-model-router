// The staff roster: one card per model line with its portrait, nickname, role, quota and current work.

import type { PluginTheme } from "@getpaseo/plugin";
import { type AgentRef, type PluginScreenProps, useAgent, useAgents, useSettings } from "@getpaseo/plugin/client";
import { Loading, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { type EffectiveProfileRow, type ProfileRole, rosterSettings } from "../shared/settings.ts";
import { type StaffCard, staffCard, staffKey, staffKeys, StaffMemberSchema, type StaffMember } from "../shared/staff.ts";
import { Portrait } from "./portrait.tsx";
import { QuotaLines, useProfileRows } from "./staff-data.tsx";
import { canPickPicture, pickPortrait } from "./web.ts";

const ROLE_LABEL: Record<ProfileRole, string> = { primary: "기본", light: "경량", advisor: "어드바이저" };
const MAX_WORK_LINES = 4;

export function RosterScreen({ theme, layout, host, navigation }: PluginScreenProps) {
  const settings = useSettings(rosterSettings);
  const preview = useProfileRows();
  const toast = useToast();
  const working = useAgents({
    hosts: [host.id],
    where: (agent) => !agent.background && agent.status === "running" && staffKey(agent.model) !== null,
    orderBy: ["lastActivityAt", "desc"],
    groupBy: (agent) => staffKey(agent.model) ?? [],
  });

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

  const { values: roster, revision } = settings;
  const rows = preview.data?.effectiveRows ?? [];
  const cards = staffKeys(roster, rows.map((row) => row.profile.model)).map((key) => staffCard(roster, key));

  const update = async (key: string, patch: Partial<StaffMember>): Promise<boolean> => {
    const nickname = patch.nickname?.trim().toLowerCase();
    if (nickname && cards.some((card) => card.key !== key && [card.nickname, card.name].some((n) => n.toLowerCase() === nickname))) {
      toast.error(`'${patch.nickname?.trim()}'은(는) 다른 직원이 쓰는 이름입니다.`);
      return false;
    }
    const member = StaffMemberSchema.parse({ ...roster.staff[key], ...patch });
    const saved = await settings.save({ staff: { ...roster.staff, [key]: member } }, revision);
    if (!saved) {
      toast.error("저장하지 못했습니다. 다시 시도해 주세요.");
      await settings.reload();
    }
    return saved;
  };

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
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14 }}>
        {cards.map((card) => (
          <StaffCardView
            key={card.key}
            card={card}
            theme={theme}
            compact={layout.compact}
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

function StaffCardView({ card, theme, compact, rows, work, onUpdate, onOpenAgent }: {
  card: StaffCard;
  theme: PluginTheme;
  compact: boolean;
  rows: readonly EffectiveProfileRow[];
  work: readonly AgentRef[];
  onUpdate(patch: Partial<StaffMember>): Promise<boolean>;
  onOpenAgent: ((agentId: string) => void) | null;
}) {
  const toast = useToast();
  const [uploading, setUploading] = useState(false);
  const muted = { color: theme.colors.foregroundMuted, fontSize: 12 } as const;
  const roles = [...new Set(rows.filter((row) => row.rule.enabled && !row.providerBlocked).flatMap((row) => row.rule.roles))];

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
            {roles.length > 0 ? `자동 배정: ${roles.map((role) => ROLE_LABEL[role]).join(" · ")}` : "자동 배정 안 함"}
          </Text>
        </View>
      </View>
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

/** Saves on Enter or when focus leaves; a rejected value goes back to the saved one. */
function EditableText({ value, placeholder, label, maxLength, theme, size, onSave }: {
  value: string;
  placeholder: string;
  label: string;
  maxLength: number;
  theme: PluginTheme;
  size: number;
  onSave(value: string): Promise<boolean>;
}) {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);
  const saving = useRef(false);
  useEffect(() => setDraft(value), [value]);

  const commit = async () => {
    setFocused(false);
    const next = draft.trim();
    if (next === value || saving.current) return setDraft(saving.current ? draft : value);
    saving.current = true;
    const saved = await onSave(next);
    saving.current = false;
    if (!saved) setDraft(value);
  };

  return (
    <TextInput
      accessibilityLabel={label}
      value={draft}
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
