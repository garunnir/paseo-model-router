// Where employees show up outside the roster: workspace rows, the pill above the composer, the sidebar entry.

import { type PluginComposerPillItemProps, type PluginPopoverProps, useAgent, useComposers } from "@getpaseo/plugin/client";
import { ComposerPill, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo } from "react";
import { Pressable, Text } from "react-native";
import { staffCard } from "../../shared/staff/staff-card.ts";
import { staffKey } from "../../shared/staff/staff-key.ts";
import { useRoster } from "../profile-queries.ts";
import { usePortraitIcon } from "./portrait.tsx";
import { ROSTER_SCREEN } from "./roster-sidebar-item.tsx";
import { AGENT_ID_KEY, StaffPanel } from "./staff-panel.tsx";
import { showsStaffButton } from "./staff-picker.tsx";

/** The way in where the staff button is missing: phones, narrow windows and tablets. */
export function StaffPill({ agentId, layout, openPopover }: PluginComposerPillItemProps) {
  const key = staffKey(useAgent(agentId, (agent) => agent.model));
  const [composer] = useComposers({ agentId });
  const stamped = !composer || composer.agent.metadata[AGENT_ID_KEY] === agentId;
  useEffect(() => {
    if (!stamped) composer?.setMetadata({ [AGENT_ID_KEY]: agentId }).catch(() => {});
    // The composer object changes with every keystroke; only the missing stamp matters.
  }, [stamped, agentId]);
  // Older apps give the popover no agent ID, so it is bound here.
  const Popover = useMemo(
    () =>
      function StaffPopoverFor(props: PluginPopoverProps) {
        return <StaffPopover {...props} agentId={agentId} />;
      },
    [agentId],
  );
  return key && !showsStaffButton(layout) ? <FacePill staff={key} onPress={() => openPopover(Popover)} /> : null;
}

function FacePill({ staff, onPress }: { staff: string; onPress(): void }) {
  const card = staffCard(useRoster(), staff);
  const icon = usePortraitIcon(card);
  return <ComposerPill icon={icon} label={card.name} title={`${card.name} · ${card.modelLabel}`} onPress={onPress} />;
}

function StaffPopover({ theme, agentId, openScreen, close }: PluginPopoverProps & { agentId: string }) {
  const [composer] = useComposers({ agentId });
  if (!composer) return null;
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      <StaffPanel composer={composer} agentId={agentId} theme={theme} onDone={close} />
      <Pressable accessibilityRole="button" onPress={() => openScreen({ screenId: ROSTER_SCREEN })}>
        <Text style={{ color: theme.colors.accent, fontSize: 13, fontWeight: "600" }}>직원 명부 열기</Text>
      </Pressable>
    </ScrollView>
  );
}
