// Whom the composer puts on a chat by itself when nobody may work with the chat's model any more. Who takes over is the
// server's answer (`takeovers` in the preview); this says whether it is put on, and that it is done once: the user who
// cancels it, or picks somebody by hand, has the last word. No React here.

import { type PreviewSnapshot, takeoverOf, takerOf } from "../../shared/route.ts";
import { labeledReadOnly, sessionAudience, sessionCategory, type SessionFacts } from "../../shared/session-category.ts";
import type { ChatModel } from "../../shared/verdict.ts";

export interface OpenChat extends ChatModel {
  agentId: string;
  mode: string | null;
  session: SessionFacts;
  /** Neither at work nor with work of its own in the background, which a move would end. */
  atRest: boolean;
}

/** Modes a chat only reads in. A profile brings its own mode, so to put one on would let the chat write. */
const READ_ONLY_MODES = new Set(["plan", "read-only"]);

export function createAutoStage() {
  /** The chats that had their turn, each with the model it was for. */
  const done = new Map<string, ChatModel>();
  const keyOf = ({ agentId, provider, model }: OpenChat) => JSON.stringify([agentId, provider, model]);
  return {
    /** The ID of the profile to put on the chat; null = leave it. `current` is the preview a screen may act on. */
    next(current: PreviewSnapshot | undefined, chat: OpenChat | null): string | null {
      if (!current || !chat || !chat.atRest || done.has(keyOf(chat))) return null;
      if (sessionAudience(chat.session) !== "root" || labeledReadOnly(chat.session) || READ_ONLY_MODES.has(chat.mode ?? "")) return null;
      const takeover = takeoverOf(current.takeovers, chat);
      return takeover && takerOf(takeover, sessionCategory(chat.session), chat.model);
    },
    /** The chat had its turn, however it went: it is not touched again for this model. */
    settle(chat: OpenChat): void {
      done.set(keyOf(chat), { provider: chat.provider, model: chat.model });
    },
    /** A model that may work again starts afresh: switched off once more, its chats get their turn again. */
    forgetUsable(current: PreviewSnapshot | undefined): void {
      if (!current) return;
      for (const [key, model] of done) if (!takeoverOf(current.takeovers, model)) done.delete(key);
    },
  };
}
