import type { PluginTheme } from "@getpaseo/plugin";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { ProfileSchedule, ScheduleWindow } from "../../shared/schedule.ts";
import { addWindow, DAY_PRESETS, draftOf, isSameDays, parseTime, scheduleOf, type ScheduleDraft, WEEK, windowNote, windowProblem } from "../schedule-text.ts";
import { Choice, TextButton } from "../staff/buttons.tsx";
import { FONT_SMALL, mutedText } from "./form-style.ts";

const MODES = [
  { key: "block", label: "이 시간에는 쉼", value: "block" },
  { key: "allow", label: "이 시간에만 씀", value: "allow" },
] as const;
const ZONES = [
  { key: "local", label: "로컬", value: "local" },
  { key: "UTC", label: "UTC", value: "UTC" },
] as const;

/** The hours of one profile, as a draft until it is saved. `onSave(null)` = no schedule any more; false = not saved. */
export function ScheduleEditor({ name, saved, locked, theme, onSave, onClose }: {
  name: string;
  saved: ProfileSchedule | undefined;
  locked: boolean;
  theme: PluginTheme;
  onSave(schedule: ProfileSchedule | null): Promise<boolean>;
  onClose(): void;
}) {
  const [draft, setDraft] = useState<ScheduleDraft>(() => draftOf(saved));
  const complete = scheduleOf(draft);
  const setWindow = (at: number, patch: Partial<ScheduleWindow>) =>
    setDraft((now) => ({ ...now, windows: now.windows.map((window, i) => (i === at ? { ...window, ...patch } : window)) }));
  const save = async (schedule: ProfileSchedule | null) => {
    if (await onSave(schedule)) onClose();
  };
  return (
    <View
      accessibilityLabel={`${name} 시간표`}
      style={{ gap: 10, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface0 }}
    >
      <Choice label="방식" options={MODES} selected={draft.mode} theme={theme} onSelect={(mode) => setDraft((now) => ({ ...now, mode }))} />
      {draft.windows.map((window, at) => (
        <WindowFields
          key={at}
          window={window}
          label={`시간대 ${at + 1}`}
          theme={theme}
          onChange={(patch) => setWindow(at, patch)}
          // The last one goes with the whole schedule.
          onRemove={draft.windows.length > 1 ? () => setDraft((now) => ({ ...now, windows: now.windows.filter((_, i) => i !== at) })) : null}
        />
      ))}
      <View style={{ flexDirection: "row" }}>
        <TextButton label="+ 시간대 추가" theme={theme} tone="quiet" onPress={() => setDraft(addWindow)} />
      </View>
      <Text style={mutedText(theme)}>
        모든 탭에 함께 적용됩니다. 쉬는 동안 새 일은 다음 순위가 맡고, 하던 대화는 그대로 이어집니다.
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        {saved ? <TextButton label="시간표 지우기" theme={theme} tone="danger" disabled={locked} onPress={() => void save(null)} /> : null}
        <View style={{ flex: 1 }} />
        <TextButton label="취소" theme={theme} tone="quiet" onPress={onClose} />
        <TextButton label="저장" theme={theme} tone="accent" disabled={locked || !complete} onPress={() => complete && void save(complete)} />
      </View>
    </View>
  );
}

function WindowFields({ window, label, theme, onChange, onRemove }: {
  window: ScheduleWindow;
  label: string;
  theme: PluginTheme;
  onChange(patch: Partial<ScheduleWindow>): void;
  onRemove: (() => void) | null;
}) {
  const problem = windowProblem(window);
  const note = problem ?? windowNote(window, Date.now());
  const toggle = (day: number) => onChange({ days: window.days.includes(day) ? window.days.filter((one) => one !== day) : [...window.days, day] });
  return (
    <View accessibilityLabel={label} style={{ gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        {DAY_PRESETS.map((preset) => (
          <Chip key={preset.label} label={preset.label} active={isSameDays(preset.days, window.days)} theme={theme} onPress={() => onChange({ days: [...preset.days] })} />
        ))}
        <View style={{ width: 6 }} />
        {WEEK.map(({ day, label: name }) => (
          <Chip key={day} label={name} spoken={`${name}요일`} active={window.days.includes(day)} theme={theme} onPress={() => toggle(day)} />
        ))}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <TimeField label={`${label} 시작`} value={window.start} theme={theme} onChange={(start) => onChange({ start })} />
        <Text style={mutedText(theme)}>~</Text>
        <TimeField label={`${label} 끝`} value={window.end} theme={theme} onChange={(end) => onChange({ end })} />
        {ZONES.map((zone) => (
          <Chip key={zone.key} label={zone.label} active={window.timezone === zone.value} theme={theme} onPress={() => onChange({ timezone: zone.value })} />
        ))}
        {onRemove ? <TextButton label="빼기" theme={theme} tone="quiet" onPress={onRemove} /> : null}
      </View>
      {note ? <Text style={{ ...mutedText(theme), color: problem ? theme.colors.statusDanger : theme.colors.foregroundMuted }}>{note}</Text> : null}
    </View>
  );
}

function Chip({ label, spoken = label, active, theme, onPress }: { label: string; spoken?: string; active: boolean; theme: PluginTheme; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: active }}
      accessibilityLabel={spoken}
      onPress={onPress}
      style={{
        minWidth: 28,
        alignItems: "center",
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: active ? theme.colors.accent : theme.colors.border,
        backgroundColor: active ? theme.colors.surface2 : "transparent",
      }}
    >
      <Text style={{ color: active ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: FONT_SMALL, fontWeight: active ? "600" : "400" }}>{label}</Text>
    </Pressable>
  );
}

/** What is typed stays as typed until the field is left; then it is written as HH:MM. */
function TimeField({ label, value, theme, onChange }: { label: string; value: string; theme: PluginTheme; onChange(value: string): void }) {
  return (
    <TextInput
      accessibilityLabel={label}
      value={value}
      placeholder="10:00"
      placeholderTextColor={theme.colors.foregroundMuted}
      maxLength={5}
      selectTextOnFocus
      onChangeText={onChange}
      onBlur={() => onChange(parseTime(value) ?? value)}
      style={{
        width: 64,
        textAlign: "center",
        color: theme.colors.foreground,
        fontSize: FONT_SMALL + 1,
        paddingHorizontal: 6,
        paddingVertical: 5,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: parseTime(value) ? theme.colors.border : theme.colors.statusDanger,
        backgroundColor: theme.colors.surface1,
      }}
    />
  );
}
