import { type PluginWorkspaceRowBadgeItemProps, useAgents } from "@getpaseo/plugin/client";
import { WorkspaceRowBadge } from "@getpaseo/plugin/client/ui";
import { staffCard, type StaffCard } from "../../shared/staff/staff-card.ts";
import { staffKey } from "../../shared/staff/staff-key.ts";
import { useRoster } from "../profile-queries.ts";
import { usePortraitIcon } from "./portrait.tsx";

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
