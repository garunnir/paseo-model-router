// The composer's model button as an employee: press it, pick a face, and that employee's agent profile is applied.
// On phones and in narrow panes a composer item sits in the sheet the model button opens, so the faces are drawn there directly.

import { type PluginComposerItemProps, type PluginHostProps, useComposer } from "@getpaseo/plugin/client";
import { Icon, Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { EffectiveProfileRow } from "../../shared/route.ts";
import { staffKeyOfLabel } from "../../shared/staff/find-staff.ts";
import { staffCard, staffKeys } from "../../shared/staff/staff-card.ts";
import { staffKey } from "../../shared/staff/staff-key.ts";
import { useProfileModelsOnly, useProfileRows, useRoster } from "../profile-queries.ts";
import { applyProfile, isInToolbar, openModelList, STAFF_BUTTON_ID, watchModelLabel } from "../web/staff-button.ts";
import { Portrait } from "./portrait.tsx";
import { StaffCards } from "./staff-cards.tsx";
import { StaffPanel } from "./staff-panel.tsx";
import { useAutoStage } from "./use-auto-stage.ts";

export const showsStaffButton = (layout: PluginHostProps["layout"]) => layout.platform === "web" && !layout.compact;

export function StaffPicker({ theme, layout }: PluginComposerItemProps) {
  useProfileModelsOnly();
  const composer = useComposer();
  const roster = useRoster();
  // Only for the name on the button: picking goes through the cards.
  const rows = useProfileRows().shown?.effectiveRows ?? [];
  const toast = useToast();
  const button = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [inSheet, setInSheet] = useState(false);
  const shown = showsStaffButton(layout);
  useEffect(() => {
    if (!shown) return;
    // Paseo also uses the sheet in narrow panes of a wide window.
    setInSheet(!isInToolbar(button.current));
    return watchModelLabel(button.current, setLabel);
  }, [shown]);
  useAutoStage(button, shown && !inSheet && !open);
  if (layout.compact || inSheet) return <StaffPanel composer={composer} theme={theme} />;
  if (!shown) return null;

  const keys = staffKeys(roster, rows.map((row) => row.profile.model));
  const currentKey = staffKeyOfLabel(label, keys) ?? staffKey(composer.agent.model);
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
          <StaffCards
            agent={composer.agent}
            currentKey={currentKey}
            stayOn={composer.context === "agent" ? composer.agent.provider : null}
            theme={theme}
            onPick={(row) => void apply(row)}
          />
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
