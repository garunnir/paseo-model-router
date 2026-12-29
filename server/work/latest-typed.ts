// Whether the current turn came from a message the user typed in Paseo (not a heartbeat, schedule, or automated prompt).

import type { PaseoApi } from "@getpaseo/client";

/**
 * The IDs the app gives to text the user typed: in an open chat, as the first message of a new one, and in the box that
 * sends a message to another employee (`client/staff/send-box.tsx`; the endings are `server/paseo/switch-provider.ts`'s).
 * Queue prompts, CLI prompts, and this plugin's own have other IDs or none.
 */
const TYPED_IDS = [/^msg_\d+_[a-z0-9]+$/, /^draft_msg_\d+_[a-z0-9]+:initial-message$/, /^staff-\d+-[a-z0-9]+(-same|-queued)?$/];

/**
 * Checks the latest `user_message` of the CURRENT turn ONLY when that message was typed by the user in Paseo.
 * Uses `{ direction: "tail", limit: 1, wholeTurns: true }` and restricts to the newest tagged `turnId`, so turns
 * triggered by `heartbeat`, `agent_message`, or `agent_finished` (projected as `tool_call`, not `user_message`) never
 * inherit a human-typed message from an earlier turn.
 */
export async function isLatestTyped(paseo: PaseoApi, agentId: string): Promise<boolean> {
  const { entries } = await paseo.agents.ref(agentId).timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
  const newestTurnId = entries.findLast((entry) => entry.turnId !== undefined)?.turnId;
  const turnEntries = newestTurnId === undefined ? entries : entries.filter((entry) => entry.turnId === newestTurnId);
  const latest = turnEntries.findLast(({ item }) => item.type === "user_message");
  if (!latest || latest.item.type !== "user_message") return false;
  const id = latest.item.clientMessageId;
  return id !== undefined && TYPED_IDS.some((shape) => shape.test(id));
}
