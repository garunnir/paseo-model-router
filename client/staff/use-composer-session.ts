// The chat a composer belongs to, as `shared/session-category.ts` reads it.

import { useAgent, useComposer } from "@getpaseo/plugin/client";
import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import type { SessionFacts } from "../../shared/session-category.ts";
import { AGENT_ID_KEY } from "./staff-panel.tsx";

/** What is read of the record. It changes all through a turn, and every composer is always mounted. */
const read = ({ labels, background, status, backgroundWork }: PluginAgentSnapshot) => ({ labels, background, status, backgroundWork });
type Read = ReturnType<typeof read> | null;
const isSame = (a: Read, b: Read) =>
  a === b ||
  (!!a && !!b && a.status === b.status && a.background === b.background &&
    JSON.stringify(a.backgroundWork) === JSON.stringify(b.backgroundWork) && JSON.stringify(a.labels) === JSON.stringify(b.labels));

export function useComposerSession() {
  const composer = useComposer();
  const { metadata } = composer.agent;
  /** False for a chat not started yet. */
  const running = composer.context === "agent";
  const agentId = running && typeof metadata[AGENT_ID_KEY] === "string" ? metadata[AGENT_ID_KEY] : "";
  /** Null until the pill has written the ID and Paseo has the record: until then nobody knows whose chat it is. */
  const agent = useAgent(agentId, read, isSame);
  const session: SessionFacts = running ? { labels: agent?.labels, background: agent?.background, metadata } : { metadata };
  return { composer, running, agentId, agent, session };
}
