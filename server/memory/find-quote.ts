// Whether the user really said it: the quote is looked up in what they typed in the chat.

import type { PaseoApi } from "@getpaseo/client";

/**
 * The IDs the app gives to text the user typed: in an open chat, as the first message of a new one, and in the box that
 * sends a message to another employee (`client/staff/send-box.tsx`; the endings are `server/paseo/switch-provider.ts`'s).
 * Queue prompts, other agents' messages and this plugin's own have other IDs or none. A shape not known here is not proof.
 */
const TYPED_IDS = [/^msg_\d+_[a-z0-9]+$/, /^draft_msg_\d+_[a-z0-9]+:initial-message$/, /^staff-\d+-[a-z0-9]+(-same|-queued)?$/];

/** How far back is looked: this many timeline items, and on to the start of the oldest turn among them. */
const RECENT_ITEMS = 200;

/** Letters and digits a quote needs: "네" is in nearly every message, so it says nothing of what the user asked for. */
export const QUOTE_MIN_LETTERS = 5;
export const isTooShort = (quote: string): boolean => (quote.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < QUOTE_MIN_LETTERS;

const oneSpace = (text: string) => text.replace(/\s+/g, " ").trim();

/** The ID of the latest message typed by the user that holds the quote word for word; null when there is none, or the quote is too short to prove anything. */
export async function messageWithQuote(paseo: PaseoApi, agentId: string, quote: string): Promise<string | null> {
  if (isTooShort(quote)) return null;
  const wanted = oneSpace(quote);
  const { entries } = await paseo.agents.ref(agentId).timeline.refetch({ direction: "tail", limit: RECENT_ITEMS, wholeTurns: true });
  const found = entries.findLast(({ item }) => {
    if (item.type !== "user_message") return false;
    const id = item.clientMessageId;
    return id !== undefined && TYPED_IDS.some((shape) => shape.test(id)) && oneSpace(item.text).includes(wanted);
  });
  return found?.item.type === "user_message" ? (found.item.clientMessageId ?? null) : null;
}
