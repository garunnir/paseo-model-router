import type { PluginTheme } from "@getpaseo/plugin";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { View } from "react-native";
import { MEMORY_CATEGORIES, type MemoryEntry, TEXT_MAX } from "../../shared/memory.ts";
import { FONT_BASE } from "../settings/form-style.ts";
import { Choice, TextButton } from "./buttons.tsx";
import { MEMORY_CATEGORY_LABEL, projectLabel } from "./memory-text.ts";

export type MemoryContent = Pick<MemoryEntry, "text" | "category" | "project">;

const CATEGORY_OPTIONS = MEMORY_CATEGORIES.map((value) => ({ key: value, label: MEMORY_CATEGORY_LABEL[value], value }));
/** A key no project has, as those are paths. */
export const EVERY_PROJECT = "*";
export const projectOptions = (projects: readonly string[]) =>
  [null, ...projects].map((value) => ({ key: value ?? EVERY_PROJECT, label: projectLabel(value), value }));

/** For a new entry and for one being edited. What is typed stays until it was saved. */
export function MemoryForm({ initial, projects, theme, busy, onSave, onCancel }: {
  initial: MemoryContent;
  projects: readonly string[];
  theme: PluginTheme;
  busy: boolean;
  onSave(content: MemoryContent): void;
  onCancel(): void;
}) {
  const [content, setContent] = useState<MemoryContent>(initial);
  const change = (patch: Partial<MemoryContent>) => setContent((current) => ({ ...current, ...patch }));
  return (
    <View style={{ gap: 10 }}>
      <TextInput
        accessibilityLabel="기억할 내용"
        multiline
        autoFocus
        editable={!busy}
        value={content.text}
        maxLength={TEXT_MAX}
        placeholder="예: 답은 짧게 쓴다"
        placeholderTextColor={theme.colors.foregroundMuted}
        onChangeText={(text) => change({ text })}
        style={{
          minHeight: 60,
          padding: 10,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: theme.colors.border,
          color: theme.colors.foreground,
          fontSize: FONT_BASE,
          textAlignVertical: "top",
        }}
      />
      <Choice label="역할" options={CATEGORY_OPTIONS} selected={content.category} theme={theme} onSelect={(category) => change({ category })} />
      <Choice label="프로젝트" options={projectOptions(projects)} selected={content.project ?? EVERY_PROJECT} theme={theme} onSelect={(project) => change({ project })} />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <TextButton label="저장" tone="accent" theme={theme} disabled={busy || !content.text.trim()} onPress={() => onSave(content)} />
        <TextButton label="취소" theme={theme} disabled={busy} onPress={onCancel} />
      </View>
    </View>
  );
}
