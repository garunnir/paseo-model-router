// The composer's 「역할」 control: which category of work the chat is for. It changes what the chat is told, never its model.
// Paseo draws a plugin's toolbar items all together or not at all, and only while every control fits with its label. So in
// the toolbar this is a button of its own, as narrow as it can say the category: Paseo's `Select` there writes the title and
// the value, and that took the staff button out of the toolbar with it.

import { type PluginComposerItemProps, useAgent, useComposer, useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, Select, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, type View } from "react-native";
import { setCategoryRpc } from "../../shared/contracts.ts";
import { CATEGORIES, type Category } from "../../shared/policy.ts";
import { atRest, CATEGORY_KEY, CATEGORY_LABEL, sessionAudience, sessionCategory } from "../../shared/session-category.ts";
import { Choice } from "../memory/buttons.tsx";
import { isInToolbar } from "../web/staff-button.ts";
import { AGENT_ID_KEY } from "./staff-panel.tsx";
import { showsStaffButton } from "./staff-picker.tsx";

const OPTIONS = CATEGORIES.map((value) => ({ key: value, value, label: CATEGORY_LABEL[value] }));
/** On the toolbar button, where the longest name alone is as wide as the staff button. */
const SHORT_LABEL: Record<Category, string> = { ...CATEGORY_LABEL, orche: "오케" };

export function CategorySelect({ theme, layout }: PluginComposerItemProps) {
  const composer = useComposer();
  const setCategory = useRpc(setCategoryRpc);
  const toast = useToast();
  const button = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const [inSheet, setInSheet] = useState(false);
  const { metadata } = composer.agent;
  const running = composer.context === "agent";
  const agentId = running && typeof metadata[AGENT_ID_KEY] === "string" ? metadata[AGENT_ID_KEY] : "";
  const agent = useAgent(agentId);
  const session = running ? { labels: agent?.labels, background: agent?.background, metadata } : { metadata };
  const offered = sessionAudience(session) !== "queue";
  const ownButton = offered && showsStaffButton(layout);
  useEffect(() => {
    // Paseo also uses the sheet in narrow panes of a wide window.
    if (ownButton) setInSheet(!isInToolbar(button.current));
  }, [ownButton]);
  if (!offered) return null;

  const category = sessionCategory(session);
  const disabled = running && !(agent && atRest(agent));
  const pick = async ({ value }: { value: Category }) => {
    // A chat not started yet is told when it opens.
    if (!running) return composer.setMetadata({ [CATEGORY_KEY]: value });
    const result = await setCategory({ agentId, category: value });
    if (result.status === "refused") throw new Error(result.reason);
  };
  // Paseo shows a rejection of its own control to the user.
  if (!ownButton || inSheet) {
    return <Select title="역할" icon="Shapes" value={category} options={OPTIONS} disabled={disabled} onValueChange={pick} />;
  }

  const choose = (value: Category) => {
    setOpen(false);
    if (value === category) return;
    pick({ value }).catch((err) => toast.error(err instanceof Error ? err.message : "역할을 바꾸지 못했습니다."));
  };
  return (
    <>
      <Pressable
        ref={button}
        accessibilityRole="button"
        accessibilityLabel={`역할 ${CATEGORY_LABEL[category]}, 바꾸기`}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          height: 28,
          paddingHorizontal: 8,
          borderRadius: 14,
          opacity: disabled ? 0.5 : 1,
          backgroundColor: pressed || open ? theme.colors.surface2 : "transparent",
        })}
      >
        <Icon name="Shapes" size={16} color={theme.colors.foregroundMuted} />
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 14 }}>
          {SHORT_LABEL[category]}
        </Text>
      </Pressable>
      <Modal title="역할" open={open} onOpenChange={setOpen}>
        <Modal.Content>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
            이 대화가 받는 안내문이 달라집니다. 모델은 바뀌지 않습니다.
          </Text>
          <Choice label="역할" options={OPTIONS} selected={category} theme={theme} onSelect={choose} />
        </Modal.Content>
      </Modal>
    </>
  );
}
