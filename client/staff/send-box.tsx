// The message that takes a running chat to another provider.

import type { PluginTheme } from "@getpaseo/plugin";
import { type PluginComposer, useRpc } from "@getpaseo/plugin/client";
import { TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { sendToStaffRpc } from "../../shared/contracts.ts";
import type { RouterProfile } from "../../shared/route.ts";
import { staffCard } from "../../shared/staff/staff-card.ts";
import { staffKey } from "../../shared/staff/staff-key.ts";
import { useRoster } from "../profile-queries.ts";
import { Portrait } from "./portrait.tsx";

/** A send without a confirmed answer. Sending the same again reuses its ID, so the daemon does not run it twice. */
let unconfirmed: { key: string; messageId: string } | null = null;

/** The message that takes the chat to another provider. It is the composer's own text, so closing the sheet loses nothing. */
export function SendBox({ composer, agentId, profile, theme, onBack, onSent }: {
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
