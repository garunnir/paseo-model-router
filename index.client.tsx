import type { PluginClientContext, PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Text, View } from "react-native";
import { RosterScreen } from "./client/roster-screen.tsx";
import { ROSTER_SCREEN, RosterSidebarItem, StaffPill, StaffRowBadge } from "./client/staff-surfaces.tsx";
import { StaffPicker } from "./client/staff-picker.tsx";
import { installStaffButtonStyle } from "./client/web.ts";
import { ModelRouterSettingsScreen } from "./client/settings-screen.tsx";
import { HANDOVER_ROW_KIND, type HandoverRow, HandoverRowSchema } from "./shared/settings.ts";

/** One line on the old agent's timeline saying why and where the session moved. */
function HandoverRowView({ item, theme }: PluginTimelineItemProps<HandoverRow>) {
  const { fromLabel, toLabel, reason } = item.data;
  return (
    <View
      style={{
        marginVertical: 6,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      }}
    >
      <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>
        ⇄ Model Router: {fromLabel} {reason} → {toLabel} 새 탭에서 이어갑니다.
      </Text>
    </View>
  );
}

export default function contribute(client: PluginClientContext) {
  const stopSettings = client.addSettingsScreen({
    id: "model-router",
    title: "Model Router",
    icon: "Route",
    Component: ModelRouterSettingsScreen,
  });

  const stopRenderer = client.addTimelineRenderer({
    kind: HANDOVER_ROW_KIND,
    version: 1,
    schema: HandoverRowSchema,
    Component: HandoverRowView,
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
    client.addComposerItem({ id: "staff", Component: StaffPicker }),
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
    stopRenderer();
    stopCommand();
  };
}
