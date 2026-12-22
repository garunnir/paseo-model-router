// The employees as cards to pick from, and the panel around them on phones.

import type { PluginTheme } from "@getpaseo/plugin";
import { type PluginComposer, useRpc } from "@getpaseo/plugin/client";
import { TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { sendToStaffRpc } from "../shared/contracts.ts";
import { isAtFloor, isUsable, profileFor } from "../shared/eligibility.ts";
import type { EffectiveProfileRow, RouterProfile } from "../shared/route.ts";
import { applyThroughComposer } from "../shared/staff/apply-profile.ts";
import { staffCard, type StaffCard, staffKeys } from "../shared/staff/staff-card.ts";
import { staffKey } from "../shared/staff/staff-key.ts";
import { Portrait } from "./portrait.tsx";
import { quotaText, useProfileRows, useRoster } from "./staff-data.tsx";

/** A composer item is not told which chat it sits in, so the pill, which is, writes the ID into the chat's metadata. */
export const AGENT_ID_KEY = "model-router.agentId";

/**
 * Picks through the plugin's composer API, the only way in the phone app. It cannot move a running chat to another
 * provider; that happens together with a message, so such a pick asks for one.
 */
export function StaffPanel({ composer, agentId = composer.agent.metadata[AGENT_ID_KEY], theme, onDone }: {
  composer: PluginComposer;
  agentId?: unknown;
  theme: PluginTheme;
  onDone?(): void;
}) {
  const toast = useToast();
  const profiles = useProfileRows().data?.effectiveRows.map((row) => row.profile) ?? [];
  const [target, setTarget] = useState<RouterProfile | null>(null);
  const { agent } = composer;
  const running = composer.context === "agent";
  const pick = async ({ profile }: EffectiveProfileRow) => {
    if (running && profile.provider !== agent.provider) {
      if (!agentId) return toast.error("여기서는 넘길 수 없습니다. 입력창 위 얼굴 알약에서 골라 주세요.");
      return setTarget(profile);
    }
    try {
      await applyThroughComposer(composer, profile, profiles);
      onDone?.();
    } catch (err) {
      toast.error(`다 바꾸지 못했습니다. 모델과 모드를 확인해 주세요. ${err instanceof Error ? err.message : ""}`);
    }
  };
  if (typeof agentId === "string" && target) {
    return (
      <SendBox
        composer={composer}
        agentId={agentId}
        profile={target}
        theme={theme}
        onBack={() => setTarget(null)}
        onSent={() => {
          setTarget(null);
          onDone?.();
        }}
      />
    );
  }
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>누구에게 맡길까요?</Text>
      <StaffCards
        agent={agent}
        currentKey={staffKey(agent.model)}
        stayOn={running ? agent.provider : null}
        theme={theme}
        onPick={(row) => void pick(row)}
      />
    </View>
  );
}

/** A send without a confirmed answer. Sending the same again reuses its ID, so the daemon does not run it twice. */
let unconfirmed: { key: string; messageId: string } | null = null;

/** The message that takes the chat to another provider. It is the composer's own text, so closing the sheet loses nothing. */
function SendBox({ composer, agentId, profile, theme, onBack, onSent }: {
  composer: PluginComposer;
  agentId: string;
  profile: RouterProfile;
  theme: PluginTheme;
  onBack(): void;
  onSent(): void;
}) {
  const toast = useToast();
  const send = useRpc(sendToStaffRpc);
  const [text, setText] = useState(composer.prompt);
  const [sending, setSending] = useState(false);
  const card = staffCard(useRoster(), staffKey(profile.model) ?? profile.id);
  const ready = text.trim().length > 0 && !sending;
  const submit = async () => {
    setSending(true);
    const key = JSON.stringify([agentId, profile.id, text]);
    if (unconfirmed?.key !== key) unconfirmed = { key, messageId: `staff-${Date.now()}-${Math.random().toString(36).slice(2)}` };
    const { messageId } = unconfirmed;
    // Emptied right away: the user can close the sheet and type on, or press the normal send button, while this runs.
    composer.setPrompt("");
    try {
      const { status, error } = await send({ agentId, profileId: profile.id, text, messageId });
      unconfirmed = null;
      if (status === "refused") throw new Error(error);
      toast.show(status === "queued" ? `하던 일이 끝나면 ${card.name}에게 넘어갑니다.` : `${card.name}에게 보냈습니다.`);
      onSent();
    } catch (err) {
      setSending(false);
      composer.insertText(text);
      toast.error(`보내지 못했습니다. 쓴 글은 그대로 있습니다. ${err instanceof Error ? err.message : ""}`);
    }
  };
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Portrait face={card} size={40} />
        <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
          {card.name}에게 할 말
        </Text>
        <Pressable accessibilityRole="button" disabled={sending} onPress={onBack} hitSlop={10}>
          <Text style={{ color: theme.colors.accent, fontSize: 13 }}>다른 직원</Text>
        </Pressable>
      </View>
      <TextInput
        accessibilityLabel={`${card.name}에게 할 말`}
        multiline
        autoFocus={!text}
        editable={!sending}
        value={text}
        placeholder="메시지를 쓰면 이 대화를 이어받습니다"
        placeholderTextColor={theme.colors.foregroundMuted}
        onChangeText={(next) => {
          setText(next);
          composer.setPrompt(next);
        }}
        style={{
          minHeight: 72,
          maxHeight: 180,
          padding: 10,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: theme.colors.border,
          color: theme.colors.foreground,
          fontSize: 15,
          textAlignVertical: "top",
        }}
      />
      <Pressable
        accessibilityRole="button"
        disabled={!ready}
        onPress={() => void submit()}
        style={{ padding: 12, borderRadius: 10, alignItems: "center", backgroundColor: theme.colors.accent, opacity: ready ? 1 : 0.5 }}
      >
        <Text style={{ color: theme.colors.accentForeground, fontSize: 15, fontWeight: "700" }}>
          {sending ? "보내는 중…" : `${card.name}에게 보내기`}
        </Text>
      </Pressable>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
        글만 갑니다. 입력창에 붙인 파일은 입력창에 남으니, 함께 보내려면 모델 버튼 → 「프로필」에서 바꾸세요.
      </Text>
    </View>
  );
}

export function StaffCards({ agent, currentKey, stayOn, theme, onPick }: {
  agent: PluginComposer["agent"];
  currentKey: string | null;
  stayOn: string | null;
  theme: PluginTheme;
  onPick(row: EffectiveProfileRow): void;
}) {
  const roster = useRoster();
  const preview = useProfileRows();
  const rows = preview.data?.effectiveRows ?? [];
  const runningKey = staffKey(agent.model);
  if (!preview.data) {
    return (
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
        {preview.isError ? "직원 프로필을 불러오지 못했습니다." : "불러오는 중…"}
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
function Candidate({ card, rows, stayOn, active, activeProvider, theme, onPick }: {
  card: StaffCard;
  rows: readonly EffectiveProfileRow[];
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
          style={{ flexDirection: "row", gap: 8 }}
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
