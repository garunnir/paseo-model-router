import type { PluginTheme } from "@getpaseo/plugin";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";

/** Saves on Enter or when focus leaves; without a draft it shows the saved value, so a rejected one falls back to it. */
export function EditableText({ value, placeholder, label, maxLength, theme, size, onSave }: {
  value: string;
  placeholder: string;
  label: string;
  maxLength: number;
  theme: PluginTheme;
  size: number;
  onSave(value: string): Promise<unknown>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);

  const commit = async () => {
    setFocused(false);
    if (draft === null) return;
    if (draft.trim() !== value) await onSave(draft.trim());
    // Text typed while this was saving is a newer draft and stays.
    setDraft((current) => (current === draft ? null : current));
  };

  return (
    <TextInput
      accessibilityLabel={label}
      value={draft ?? value}
      placeholder={placeholder}
      placeholderTextColor={theme.colors.foregroundMuted}
      maxLength={maxLength}
      onChangeText={setDraft}
      onFocus={() => setFocused(true)}
      onBlur={() => void commit()}
      submitBehavior="blurAndSubmit"
      style={{
        color: theme.colors.foreground,
        fontSize: size,
        fontWeight: size > 14 ? "700" : "400",
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: focused ? theme.colors.accent : theme.colors.border,
        backgroundColor: theme.colors.surface0,
      }}
    />
  );
}
