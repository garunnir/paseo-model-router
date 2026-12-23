import type { PluginClientContext } from "@getpaseo/plugin/client";
import { limitModelRows } from "./client/web/model-rows.ts";
import { ModelRouterSettingsScreen } from "./client/settings/settings-screen.tsx";
import { CategorySelect } from "./client/staff/category-select.tsx";
import { RosterScreen } from "./client/staff/roster-screen.tsx";
import { ROSTER_SCREEN, RosterSidebarItem } from "./client/staff/roster-sidebar-item.tsx";
import { StaffPicker } from "./client/staff/staff-picker.tsx";
import { StaffPill } from "./client/staff/staff-pill.tsx";
import { StaffRowBadge } from "./client/staff/staff-row-badge.tsx";
import { installStaffButtonStyle } from "./client/web/staff-button.ts";

export default function contribute(client: PluginClientContext) {
  const stopSettings = client.addSettingsScreen({
    id: "model-router",
    title: "Model Router",
    icon: "Route",
    Component: ModelRouterSettingsScreen,
  });

  const stopCommand = client.addCommandCenterItem({
    id: "open-model-router-settings",
    title: "Model Router 설정 열기",
    icon: "Route",
    context: "global",
    keywords: ["model", "router", "quota", "priority", "모델", "라우터", "할당량"],
    onSelect({ openSettings }) {
      openSettings("model-router");
    },
  });

  const stopStaff = [
    client.addScreen({ id: ROSTER_SCREEN, title: "직원 명부", Component: RosterScreen }),
    client.addSidebarHeaderItem({ id: ROSTER_SCREEN, title: "직원 명부", Component: RosterSidebarItem }),
    client.addWorkspaceRowBadgeItem({ id: "staff", title: "담당 직원", icon: "Users", Component: StaffRowBadge }),
    installStaffButtonStyle(),
    () => limitModelRows(null),
    client.addComposerItem({ id: "staff", Component: StaffPicker }),
    client.addComposerItem({ id: "category", Component: CategorySelect }),
    client.addComposerPillItem({ id: "staff", title: "담당 직원", Component: StaffPill }),
    client.addCommandCenterItem({
      id: "open-roster",
      title: "직원 명부 열기",
      icon: "Users",
      context: "global",
      keywords: ["staff", "roster", "model", "직원", "명부", "별명", "모델"],
      onSelect({ openScreen }) {
        openScreen({ screenId: ROSTER_SCREEN });
      },
    }),
  ];

  return () => {
    for (const stop of stopStaff) void stop();
    stopSettings();
    stopCommand();
  };
}
