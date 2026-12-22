// The composer's model button as an employee: press it, pick a face, and that employee's agent profile is applied.

import type { PluginTheme } from "@getpaseo/plugin";
import { type PluginComposerItemProps, type PluginHostProps, useComposer } from "@getpaseo/plugin/client";
import { Icon, Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { EffectiveProfileRow } from "../shared/settings.ts";
import { isAtFloor, isUsable, profileFor, type StaffCard, staffCard, staffKey, staffKeyOfLabel, staffKeys } from "../shared/staff.ts";
import { Portrait } from "./portrait.tsx";
import { quotaText, useProfileRows, useRoster } from "./staff-data.tsx";
import { applyProfile, openModelList, STAFF_BUTTON_ID, watchModelLabel } from "./web.ts";

export const showsStaffButton = (layout: PluginHostProps["layout"]) => layout.platform === "web" && !layout.compact;

export function StaffPicker({ theme, layout }: PluginComposerItemProps) {
  const composer = useComposer();
  const roster = useRoster();
  const preview = useProfileRows();
  const toast = useToast();
  const button = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const shown = showsStaffButton(layout);
  useEffect(() => (shown ? watchModelLabel(button.current, setLabel) : undefined), [shown]);
  if (!shown) return null;

  const { provider, model } = composer.agent;
  const rows = preview.data?.effectiveRows ?? [];
  const keys = staffKeys(roster, rows.map((row) => row.profile.model));
  const runningKey = staffKey(model);
  const currentKey = staffKeyOfLabel(label, keys) ?? runningKey;
  const current = currentKey ? staffCard(roster, currentKey) : null;

  const apply = async (row: EffectiveProfileRow) => {
    setOpen(false);
    try {
      await applyProfile(button.current, row.profile.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "직원을 바꾸지 못했습니다.");
    }
  };

  return (
    <>
      <Pressable
        ref={button}
        testID={STAFF_BUTTON_ID}
        accessibilityRole="button"
        accessibilityLabel={current ? `담당 직원 ${current.name}, 바꾸기` : "직원 고르기"}
        onPress={() => setOpen(true)}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          height: 28,
          paddingHorizontal: 8,
          borderRadius: 14,
          backgroundColor: pressed || open ? theme.colors.surface2 : "transparent",
        })}
      >
        {current ? <Portrait face={current} size={20} /> : <Icon name="Users" size={16} color={theme.colors.foregroundMuted} />}
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 14 }}>
          {current?.name ?? "직원 고르기"}
        </Text>
        <Icon name="ChevronDown" size={14} color={theme.colors.foregroundMuted} />
      </Pressable>
      <Modal title="누구에게 맡길까요?" open={open} onOpenChange={setOpen}>
        <Modal.Content>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            {keys.map((key) => (
              <Candidate
                key={key}
                card={staffCard(roster, key)}
                rows={rows.filter((row) => staffKey(row.profile.model) === key)}
                stayOn={composer.context === "agent" ? provider : null}
                active={key === currentKey}
                activeProvider={key === currentKey && key === runningKey ? provider : null}
                theme={theme}
                onPick={(row) => void apply(row)}
              />
            ))}
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setOpen(false);
              openModelList(button.current);
            }}
          >
            <Text style={{ color: theme.colors.accent, fontSize: 13 }}>기본 모델 목록</Text>
          </Pressable>
        </Modal.Content>
      </Modal>
    </>
  );
}

/** Pressing the card uses the best profile; an employee with several providers also lists them one by one. */
function Candidate({ card, rows, stayOn, active, activeProvider, theme, onPick }: {
  card: StaffCard;
  rows: readonly EffectiveProfileRow[];
  stayOn: string | null;
  active: boolean;
  /** Null while a switch waits for the next message. */
  activeProvider: string | null;
  theme: PluginTheme;
  onPick(row: EffectiveProfileRow): void;
}) {
  const usable = rows.filter(isUsable);
  const best = profileFor(rows, stayOn);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${card.name}에게 맡기기`}
      disabled={!best}
      onPress={() => best && onPick(best)}
      style={{
        width: 220,
        flexGrow: 1,
        padding: 10,
        gap: 8,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: active ? theme.colors.accent : theme.colors.border,
        backgroundColor: theme.colors.surface1,
        opacity: best ? 1 : 0.5,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Portrait face={card} size={56} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "700" }}>
            {card.name}
          </Text>
          <Text numberOfLines={2} style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
            {card.specialty || card.modelLabel}
          </Text>
        </View>
      </View>
      {usable.length === 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>쓸 수 있는 프로필 없음</Text>
      ) : null}
      {usable.map((row) => (
        <Pressable
          key={row.profile.id}
          accessibilityRole="button"
          accessibilityLabel={`${card.name}, ${row.profile.name} 프로필로 맡기기`}
          onPress={() => onPick(row)}
          style={{ flexDirection: "row", gap: 8 }}
        >
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              fontSize: 12,
              fontWeight: row === best ? "700" : "400",
              color: row === best ? theme.colors.foreground : theme.colors.foregroundMuted,
            }}
          >
            {row.profile.provider === activeProvider ? "✓ " : ""}
            {row.profile.provider}
          </Text>
          <Text style={{ fontSize: 12, color: isAtFloor(row) ? theme.colors.statusDanger : theme.colors.foreground }}>
            {quotaText(row)}
          </Text>
        </Pressable>
      ))}
    </Pressable>
  );
}
