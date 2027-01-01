// How a profile's schedule shows beside its name: a clock when it has one, and the words when it rests.

import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import type { ScheduleState } from "../shared/schedule.ts";
import { restText, stateText } from "./schedule-text.ts";

export function RestBadge({ state, theme }: { state: ScheduleState; theme: PluginTheme }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 7, paddingVertical: 1, borderRadius: 9, borderWidth: 1, borderColor: theme.colors.statusWarning }}>
      <Icon name="Clock" size={11} color={theme.colors.statusWarning} />
      <Text numberOfLines={1} style={{ color: theme.colors.statusWarning, fontSize: 11, fontWeight: "700" }}>{restText(state, Date.now())}</Text>
    </View>
  );
}

/** Only says that there are hours set; the words are for who cannot see it. */
export function ScheduleMark({ state, theme }: { state: ScheduleState; theme: PluginTheme }) {
  return (
    <View accessible accessibilityLabel={`시간표: ${stateText(state, Date.now())}`} style={{ justifyContent: "center" }}>
      <Icon name="Clock" size={12} color={state.active ? theme.colors.foregroundMuted : theme.colors.statusWarning} />
    </View>
  );
}
