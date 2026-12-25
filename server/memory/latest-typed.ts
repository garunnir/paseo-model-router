// Whether the current turn came from a message the user typed in Paseo (not a heartbeat, schedule, or automated prompt).

import type { PaseoApi } from "@getpaseo/client";

/**
 * The IDs the app gives to text the user typed: in an open chat, as the first message of a new one, and in the box that
 * sends a message to another employee (`client/staff/send-box.tsx`; the endings are `server/paseo/switch-provider.ts`'s).
 * Queue prompts, CLI prompts, and this plugin's own have other IDs or none.
 */
const TYPED_IDS = [/^msg_\d+_[a-z0-9]+$/, /^draft_msg_\d+_[a-z0-9]+:initial-message$/, /^staff-\d+-[a-z0-9]+(-same|-queued)?$/];

/** Cap stored provenance text (in Unicode code points) so a long user prompt does not bloat memory.json. */
export const PROVENANCE_MAX = 160;

const oneSpace = (text: string) => text.replace(/\s+/g, " ").trim();

export function trimProvenance(text: string): string {
  const chars = Array.from(oneSpace(text));
  if (chars.length <= PROVENANCE_MAX) return chars.join("");
  return `${chars.slice(0, PROVENANCE_MAX - 1).join("").trimEnd()}…`;
}

export interface TypedUserMessage {
  id: string;
  text: string;
}

/**
 * Returns the latest `user_message` of the CURRENT turn ONLY when that message was typed by the user in Paseo.
 * Uses `{ direction: "tail", limit: 1, wholeTurns: true }` and restricts to the newest tagged `turnId`, so turns
 * triggered by `heartbeat`, `agent_message`, or `agent_finished` (projected as `tool_call`, not `user_message`) never
 * inherit a human-typed message from an earlier turn.
 */
export async function latestTypedMessage(paseo: PaseoApi, agentId: string): Promise<TypedUserMessage | null> {
  const { entries } = await paseo.agents.ref(agentId).timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
  const newestTurnId = entries.findLast((entry) => entry.turnId !== undefined)?.turnId;
  const turnEntries = newestTurnId === undefined ? entries : entries.filter((entry) => entry.turnId === newestTurnId);
  const latest = turnEntries.findLast(({ item }) => item.type === "user_message");
  if (!latest || latest.item.type !== "user_message") return null;
  const id = latest.item.clientMessageId;
  if (id === undefined || !TYPED_IDS.some((shape) => shape.test(id))) return null;
  return { id, text: trimProvenance(latest.item.text) };
}
