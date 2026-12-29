import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Text } from "react-native";
import type { MemoryRow } from "../../shared/memory.ts";

export function memoryRow({ item, theme }: PluginTimelineItemProps<MemoryRow>) {
  const { entry, removed, text } = item.data;
  return <Text style={{ color: theme.colors.foreground }}>{removed ? "삭제된 기억" : "이전 기억 기록"} · {entry?.text ?? text}</Text>;
}
