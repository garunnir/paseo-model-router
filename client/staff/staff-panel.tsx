// The cards as phones and narrow panes show them, where a pick goes through the plugin's composer API.

import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginComposer } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View } from "react-native";
import type { EffectiveProfileRow, RouterProfile } from "../../shared/route.ts";
import { applyThroughComposer } from "../../shared/staff/apply-profile.ts";
import { staffKey } from "../../shared/staff/staff-key.ts";
import { useProfileRows } from "../profile-queries.ts";
import { SendBox } from "./send-box.tsx";
import { StaffCards } from "./staff-cards.tsx";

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
  const profiles = useProfileRows().current?.effectiveRows.map((row) => row.profile) ?? [];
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
