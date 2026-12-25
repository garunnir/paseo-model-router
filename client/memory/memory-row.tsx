// The row in a chat that says what was recorded there, with the way to take it back or approve it.

import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Text, View } from "react-native";
import type { input, output } from "zod";
import type { memoryChangeRpc } from "../../shared/contracts.ts";
import type { MemoryRow } from "../../shared/memory.ts";
import { FONT_BASE, FONT_SMALL, mutedText } from "../settings/form-style.ts";
import { TextButton } from "./buttons.tsx";
import { rowView } from "./memory-text.ts";

type SendChange = (asked: input<typeof memoryChangeRpc.input>) => Promise<output<typeof memoryChangeRpc.output>>;

const ACTION_LABEL = { approve: "승인", delete: "버리기", undo: "되돌리기" } as const;

/** `send` is the plugin's own RPC: whether hooks for RPCs and toasts work inside a timeline row is not documented. */
export function memoryRow(send: SendChange) {
  return function MemoryTimelineRow({ agentId, item, theme }: PluginTimelineItemProps<MemoryRow>) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const { entry, rowId, text, removed } = item.data;
    const view = rowView(item.data);
    const press = async (kind: (typeof view.actions)[number]) => {
      const change = entry
        ? { kind, id: entry.id, rev: entry.rev }
        : kind === "undo" && removed
          ? { kind: "add" as const, text, category: removed.category, project: removed.project }
          : null;
      if (!change) return;
      setBusy(true);
      setError(null);
      try {
        // The server shows this row again with what there is then.
        const { status, reason } = await send({ change, row: { agentId, rowId, text } });
        if (status === "refused") setError(reason ?? "바꾸지 못했습니다.");
      } catch (err) {
        setError(err instanceof Error ? err.message : "바꾸지 못했습니다.");
      } finally {
        setBusy(false);
      }
    };
    return (
      <View style={{ gap: 4, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: FONT_BASE }}>
          <Text style={{ fontWeight: "600" }}>{`${view.title}: `}</Text>
          {view.text}
        </Text>
        {view.detail ? <Text style={mutedText(theme)}>{view.detail}</Text> : null}
        {view.actions.length > 0 ? (
          <View style={{ flexDirection: "row", gap: 8 }}>
            {view.actions.map((kind) => (
              <TextButton key={kind} label={ACTION_LABEL[kind]} tone={kind === "approve" ? "accent" : "plain"} theme={theme} disabled={busy} onPress={() => void press(kind)} />
            ))}
          </View>
        ) : null}
        {error ? <Text style={{ color: theme.colors.statusDanger, fontSize: FONT_SMALL }}>{error}</Text> : null}
      </View>
    );
  };
}
