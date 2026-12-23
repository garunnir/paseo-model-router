import type { PluginTheme } from "@getpaseo/plugin";
import { useState } from "react";
import { Text, View } from "react-native";
import type { MemoryEntry, UserChange } from "../../shared/memory.ts";
import { FONT_BASE, mutedText } from "../settings/form-style.ts";
import { TextButton } from "./buttons.tsx";
import { MemoryForm } from "./memory-form.tsx";
import { originText, scopeText } from "./memory-text.ts";

export function MemoryCard({ entry, replacing, projects, theme, busy, onChange, onOpenChat }: {
  entry: MemoryEntry;
  /** On a candidate: the text it would take the place of. */
  replacing: string | undefined;
  projects: readonly string[];
  theme: PluginTheme;
  busy: boolean;
  /** True once it was saved. */
  onChange(change: UserChange): Promise<boolean>;
  onOpenChat: (() => void) | null;
}) {
  // The entry as it was when the form opened: a save over a newer one is refused, not lost.
  const [editing, setEditing] = useState<MemoryEntry | null>(null);
  // Asked for the entry in this state: one that changed meanwhile is asked for again.
  const [askedRev, setAskedRev] = useState<number | null>(null);
  const asked = askedRev === entry.rev;
  const seen = { id: entry.id, rev: entry.rev };
  const pending = entry.status === "pending";
  return (
    <View
      style={{
        gap: 8,
        padding: 14,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: pending ? theme.colors.statusWarning : theme.colors.border,
        backgroundColor: theme.colors.surface1,
      }}
    >
      {editing ? (
        <MemoryForm
          initial={editing}
          projects={projects}
          theme={theme}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSave={async ({ text, category, project }) => {
            if (await onChange({ kind: "edit", id: editing.id, rev: editing.rev, text, category, project })) setEditing(null);
          }}
        />
      ) : (
        <>
          <Text style={{ color: theme.colors.foreground, fontSize: FONT_BASE }}>{entry.text}</Text>
          <Text style={mutedText(theme)}>{pending ? `승인 대기 · ${scopeText(entry)}` : scopeText(entry)}</Text>
          {replacing ? <Text style={mutedText(theme)}>{`승인하면 「${replacing}」 대신 들어갑니다.`}</Text> : null}
          <Text style={mutedText(theme)}>{originText(entry.source)}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {pending ? <TextButton label="승인" tone="accent" theme={theme} disabled={busy} onPress={() => void onChange({ kind: "approve", ...seen })} /> : null}
            <TextButton label="고치기" theme={theme} disabled={busy} onPress={() => setEditing(entry)} />
            {entry.previous ? <TextButton label="되돌리기" theme={theme} disabled={busy} onPress={() => void onChange({ kind: "undo", ...seen })} /> : null}
            {/* A deletion cannot be undone, so it takes two presses. */}
            <TextButton
              label={asked ? "정말 삭제" : pending ? "버리기" : "삭제"}
              tone={asked ? "danger" : "plain"}
              theme={theme}
              disabled={busy}
              onPress={() => (asked ? void onChange({ kind: "delete", ...seen }) : setAskedRev(entry.rev))}
            />
            {asked ? <TextButton label="그대로 두기" theme={theme} disabled={busy} onPress={() => setAskedRev(null)} /> : null}
            {onOpenChat ? <TextButton label="대화 열기" theme={theme} onPress={onOpenChat} /> : null}
          </View>
        </>
      )}
    </View>
  );
}
