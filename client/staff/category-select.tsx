// The composer's 「역할」 control: which category of work the chat is for. It changes what the chat is told, never its model.

import { type PluginComposerItemProps, useAgent, useComposer, useRpc } from "@getpaseo/plugin/client";
import { Select } from "@getpaseo/plugin/client/ui";
import { setCategoryRpc } from "../../shared/contracts.ts";
import { CATEGORIES, type Category } from "../../shared/policy.ts";
import { CATEGORY_KEY, sessionAudience, sessionCategory } from "../../shared/session-category.ts";
import { CATEGORY_LABEL } from "../labels.ts";
import { AGENT_ID_KEY } from "./staff-panel.tsx";

const OPTIONS = CATEGORIES.map((value) => ({ value, label: CATEGORY_LABEL[value] }));

export function CategorySelect(_props: PluginComposerItemProps) {
  const composer = useComposer();
  const setCategory = useRpc(setCategoryRpc);
  const { metadata } = composer.agent;
  const running = composer.context === "agent";
  const agentId = running && typeof metadata[AGENT_ID_KEY] === "string" ? metadata[AGENT_ID_KEY] : "";
  const agent = useAgent(agentId);
  const session = running ? { labels: agent?.labels, background: agent?.background, metadata } : { metadata };
  if (sessionAudience(session) === "queue") return null;

  const pick = async ({ value }: { value: Category }) => {
    // A chat not started yet is told when it opens.
    if (!running) return composer.setMetadata({ [CATEGORY_KEY]: value });
    const result = await setCategory({ agentId, category: value });
    // Paseo shows a rejection to the user.
    if (result.status === "refused") throw new Error(result.reason);
  };
  const atRest = agent !== null && agent.status !== "running" && agent.status !== "initializing" && agent.backgroundWork.count === 0;
  return (
    <Select
      title="역할"
      icon="Shapes"
      value={sessionCategory(session)}
      options={OPTIONS}
      disabled={running && !atRest}
      onValueChange={pick}
    />
  );
}
