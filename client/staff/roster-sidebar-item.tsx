import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";

export const ROSTER_SCREEN = "roster";

export function RosterSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="Users"
      active={currentScreen?.screenId === ROSTER_SCREEN}
      onPress={() => openScreen({ screenId: ROSTER_SCREEN })}
    />
  );
}
