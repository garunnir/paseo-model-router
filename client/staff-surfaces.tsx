// Where employees show up outside the roster: workspace rows, the pill above the composer, the sidebar entry.

import {
  type PluginComposerPillItemProps,
  type PluginPopoverProps,
  type PluginSidebarItemProps,
  type PluginWorkspaceRowBadgeItemProps,
  useAgent,
  useAgents,
} from "@getpaseo/plugin/client";
import { ComposerPill, ScrollView, SidebarRow, WorkspaceRowBadge } from "@getpaseo/plugin/client/ui";
import { useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import { type StaffCard, staffCard, staffKey } from "../shared/staff.ts";
import { Portrait, usePortraitIcon } from "./portrait.tsx";
import { showsStaffButton } from "./staff-picker.tsx";
import { QuotaLines, useProfileRows, useRoster } from "./staff-data.tsx";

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

/** Only where the staff button is missing: phones and narrow windows. */
export function StaffPill({ agentId, layout, openPopover }: PluginComposerPillItemProps) {
  const key = staffKey(useAgent(agentId, (agent) => agent.model));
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

function StaffPopover({ theme, agentId, openScreen }: PluginPopoverProps & { agentId: string }) {
  const agent = useAgent(agentId, ({ model, provider }) => ({ model, provider }));
  const roster = useRoster();
  const preview = useProfileRows();
  const key = staffKey(agent?.model);
  if (!agent || !key) return null;
  const card = staffCard(roster, key);
  const rows = (preview.data?.effectiveRows ?? []).filter((row) => staffKey(row.profile.model) === key);
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      <View style={{ flexDirection: "row", gap: 14, alignItems: "center" }}>
        <Portrait face={card} size={112} />
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 18, fontWeight: "700" }}>{card.name}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{agent.model}</Text>
          {card.specialty ? (
            <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{card.specialty}</Text>
          ) : null}
        </View>
      </View>
      <QuotaLines rows={rows} theme={theme} currentProvider={agent.provider} />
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
