import type { PaseoApi } from "@getpaseo/client";

// The models chats are being moved to. While Paseo moves a chat to another provider it opens the new session, and neither
// the open request nor the chat's record names the new model: who asks for the move says it here, the open hook takes it.
// Moves the user makes in Paseo's own model list do not pass through here.

/**
 * A message that waits in Paseo's queue opens its session only after the running turn, which can take long; one the user
 * withdrew never does, and nobody tells the plugin. Past this a move counts as withdrawn: its session, if it still comes,
 * opens without the rules of its model, which is better than another one with the wrong rules.
 */
export const SWITCH_TTL_MS = 60 * 60 * 1000;

type Move = {
  provider: string;
  model: string | null;
  at: number;
}

export function createPendingSwitches(now: () => number = Date.now) {
  /** Per chat, oldest first: one can wait in the queue while another is asked for. */
  const writes = new Map<string, Promise<void>>();
  const moves = new Map<string, Move[]>();
  const keep = (agentId: string, left: Move[]) => void (left.length > 0 ? moves.set(agentId, left) : moves.delete(agentId));
  const live = (agentId: string) => (moves.get(agentId) ?? []).filter(({ at }) => now() - at < SWITCH_TTL_MS);
  return {
    async publish(paseo: PaseoApi, agentId: string) {
      const next = (writes.get(agentId) ?? Promise.resolve()).catch(() => {}).then(async () => {
        const list = live(agentId);
        await paseo.agents.ref(agentId).setMetadata({ "model-router.pendingMoves": list.length ? list : null });
      });
      writes.set(agentId, next);
      try { await next; }
      finally { if (writes.get(agentId) === next) writes.delete(agentId); }
    },
    /** Before the daemon is asked. `cancel` takes back this move alone, whatever else is expected of the chat; after it was taken it does nothing. */
    expect(agentId: string, provider: string, model: string | null | undefined): { cancel(): void } {
      const move: Move = { provider, model: model ?? null, at: now() };
      keep(agentId, [...live(agentId), move]);
      return { cancel: () => keep(agentId, live(agentId).filter((other) => other !== move)) };
    },
    /**
     * The model of the move that creates this session, or null. Creating it leaves behind every move asked for earlier, and
     * all of them when none is to this provider. A turn the user stops does not: Paseo then only holds its queue, and
     * sends what is in it after the next prompt.
     */
    take(agentId: string, provider: string): string | null {
      const expected = live(agentId);
      const at = expected.findIndex((move) => move.provider === provider);
      keep(agentId, at < 0 ? [] : expected.slice(at + 1));
      return expected[at]?.model ?? null;
    },
  };
}

/** Those of the running plugin. */
export const pendingSwitches = createPendingSwitches();
