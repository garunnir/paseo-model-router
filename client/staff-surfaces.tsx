// Where employees show up outside the roster: workspace rows, the pill above the composer, the sidebar entry.

import {
  type PluginComposerPillItemProps,
  type PluginPopoverProps,
  type PluginSidebarItemProps,
  type PluginWorkspaceRowBadgeItemProps,
  useAgent,
  useAgents,
  useComposers,
} from "@getpaseo/plugin/client";
import { ComposerPill, ScrollView, SidebarRow, WorkspaceRowBadge } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo } from "react";
import { Pressable, Text } from "react-native";
import { staffCard, type StaffCard } from "../shared/staff/staff-card.ts";
import { staffKey } from "../shared/staff/staff-key.ts";
import { usePortraitIcon } from "./portrait.tsx";
import { AGENT_ID_KEY, StaffPanel } from "./staff-cards.tsx";
import { useRoster } from "./staff-data.tsx";
import { showsStaffButton } from "./staff-picker.tsx";

export const ROSTER_SCREEN = "roster";
const MAX_FACES = 3;

/** Faces of the models working in a workspace, latest first; only a lone face has room for its name. */
export function StaffRowBadge({ workspaceId, host }: PluginWorkspaceRowBadgeItemProps) {
  const roster = useRoster();
  const groups = useAgents({
    hosts: [host.id],
    where: (agent) => agent.workspaceId === workspaceId && !agent.background && staffKey(agent.model) !== null,
    orderBy: ["lastActivityAt", "desc"],
    groupBy: (agent) => staffKey(agent.model) ?? [],
  });
  return (
    <>
      {groups.slice(0, MAX_FACES).map((group) => (
        <FaceBadge key={group.key} card={staffCard(roster, group.key)} named={groups.length === 1} />
      ))}
    </>
  );
}

function FaceBadge({ card, named }: { card: StaffCard; named: boolean }) {
  const icon = usePortraitIcon(card);
  return <WorkspaceRowBadge icon={icon} label={named ? card.name : undefined} accessibilityLabel={card.name} />;
}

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

export function RosterSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="Users"
      active={currentScreen?.screenId === ROSTER_SCREEN}
      onPress={() => openScreen({ screenId: ROSTER_SCREEN })}
    />
  );
}
