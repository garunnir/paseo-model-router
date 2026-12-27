// Keeps the orchestrator of a work from doing its units, whatever the provider (`work/hold.ts`). A chat is held while its
// record names it the orchestrator of a work, that work's page is there, and the chat is in a mode that asks. All three are
// read at each event and none is kept here. When anything fails, the request stays for the user to answer.
//
// What the mode of a chat is to be when its turn ends is said in one place, `modeToSet`, and set in one, `setModeByRule`:
// - While the page of its work is there: the asking mode. When the chat ended that work itself in this very turn, and was
//   in the hold of it (`isInHoldOf`) both then and now: the mode of the user's profile for its provider and model. Else it
//   stays as it is.
// - Decided from the record, the page and the profiles as they are once the daemon is reached, nothing from before; the
//   record is the last thing waited for. What changes between that and Paseo's own change is not seen.
// - That a chat ended its work is noted on the turn it runs in, in memory, and goes with that turn, used or not, or with
//   the next page the chat writes. No mode is ever saved.

import type { PluginHookAgent, PluginServerContext } from "@getpaseo/plugin/server";
import type { PaseoApi } from "@getpaseo/client";
import { orchestratedWork, type SessionFacts } from "../../shared/session-category.ts";
import { readConfigFile } from "../paseo/config-file.ts";
import { withDaemon } from "../paseo/daemon-client.ts";
import { pluginDir } from "../paseo/plugin-dir.ts";
import { holdAnswer, isAsking, modeToHold } from "../work/hold.ts";
import { workIsOpen } from "../work/work-pages.ts";

/** Whether the session orchestrates a work whose page is there. Throws when that cannot be told. */
export async function isHeld(session: SessionFacts): Promise<boolean> {
  const work = orchestratedWork(session);
  return work !== null && workIsOpen(pluginDir(), work);
}

/** A chat as it is now; null when it is archived or has no record. `isOpen` = the page of the work it orchestrates is there. */
async function readChat(agent: PluginHookAgent, paseo: PaseoApi) {
  const live = (await paseo.agents.ref(agent.id).refresh())?.agent;
  if (!live || live.archivedAt) return null;
  const work = orchestratedWork({ background: agent.background, labels: live.labels, metadata: live.metadata });
  return { live, work, isOpen: work !== null && workIsOpen(pluginDir(), work) };
}
type Chat = NonNullable<Awaited<ReturnType<typeof readChat>>>;

/** Whether the chat is the orchestrator of this work and in the very mode the hold sets: what a raising takes, when the work is ended and when the turn is. */
function isInHoldOf({ live: { provider, currentModeId }, work }: Chat, ended: string): boolean {
  const asking = modeToHold(provider, null);
  return work === ended && asking !== null && currentModeId === asking;
}

interface Turn {
  id: string;
  /** The work the chat ended in it while in the hold of it. */
  ended: string | null;
}
/** The turn each chat is in, by its ID. One that Paseo gives no ID is not here: its end could not be told from another's. */
const turns = new Map<string, Turn>();

/**
 * Ends a work for a chat; `deletePage` throws when that is refused. The record can only be waited for, so it is read on both
 * sides of the deletion, and the end is noted only if the chat was in the hold of the work each time. The note is made at
 * once after the deletion and can then only be taken back, so none comes after a page the chat writes next.
 */
export async function endWork(agent: PluginHookAgent, work: string, paseo: PaseoApi, deletePage: () => Promise<void>): Promise<void> {
  // The turn that runs now: once that is over, nobody reads its note.
  const turn = turns.get(agent.id);
  const isInHold = async () => {
    try {
      const chat = await readChat(agent, paseo);
      return chat !== null && isInHoldOf(chat, work);
    } catch (err) {
      console.error("[model-router] orchestrator that ends its work keeps its mode:", err);
      return false;
    }
  };
  const wasInHold = await isInHold();
  await deletePage();
  if (!turn || !wasInHold) return;
  turn.ended = work;
  if (!(await isInHold())) turn.ended = null;
}

/** To be called when the chat has written a page: that it ended a work before says nothing of the one it has now, be it of the same name. */
export function forgetEnd(agentId: string): void {
  const turn = turns.get(agentId);
  if (turn) turn.ended = null;
}

/** Null = the chat keeps its mode. The profiles are read for a raising alone: a chat is held whether they can be read or not. */
function modeToSet(chat: Chat, ended: string | null): string | null {
  const { provider, model, currentModeId } = chat.live;
  if (chat.isOpen) return modeToHold(provider, currentModeId);
  if (ended === null || !isInHoldOf(chat, ended)) return null;
  const config = readConfigFile();
  if (!config) throw new Error("the profiles cannot be read from Paseo's config.json");
  const modes = new Set(config.profiles.filter((profile) => profile.provider === provider && profile.model === (model ?? null)).map(({ modeId }) => modeId));
  const [mode = null] = modes;
  return modes.size === 1 && mode !== currentModeId ? mode : null;
}

/** The plugin API cannot change a mode, so the daemon is asked, which refuses when the chat has gone to another provider meanwhile. */
async function setModeByRule(agent: PluginHookAgent, ended: string | null, paseo: PaseoApi, connect: typeof withDaemon): Promise<void> {
  const decide = async () => {
    const chat = await readChat(agent, paseo);
    const mode = chat && modeToSet(chat, ended);
    return mode && { mode, provider: chat.live.provider };
  };
  // Reaching the daemon takes long, so it is done only when there seems to be something to change.
  if (!(await decide())) return;
  await connect("model-router-hold", async (daemon) => {
    const change = await decide();
    if (change) await daemon.setAgentMode(agent.id, change.mode, { expectedProvider: change.provider });
  });
}

export function addOrchestratorHold(server: PluginServerContext, connect: typeof withDaemon = withDaemon): () => void {
  const stops = [
    server.addHook("agent.permission.before", async ({ agent, request }, { paseo }) => {
      try {
        const response = holdAnswer(request);
        if (!response) return;
        const chat = await readChat(agent, paseo);
        // In another mode the user has raised it by hand, which frees the chat until the turn ends.
        if (!chat?.isOpen || !isAsking(chat.live.provider, chat.live.currentModeId)) return;
        await paseo.agents.ref(agent.id).respondToPermission({ requestId: request.id, response });
      } catch (err) {
        console.error("[model-router] request of an orchestrator left to the user:", err);
      }
    }),
    server.addHook("agent.turn.before", async ({ agent, turnId }) => {
      if (turnId === null) turns.delete(agent.id);
      else turns.set(agent.id, { id: turnId, ended: null });
    }),
    // After the turn that wrote the page or ended the work, and after one in a mode that was raised by hand or by another
    // agent. During a turn some providers refuse the change: a lowering is then made after the next turn, a raising never.
    // Paseo does not wait for this before it starts a turn that was queued.
    server.addHook("agent.turn.after", async ({ agent, turnId }, { paseo }) => {
      const turn = turns.get(agent.id);
      const its = turn?.id === turnId ? turn : undefined;
      if (its) turns.delete(agent.id);
      try {
        await setModeByRule(agent, its?.ended ?? null, paseo, connect);
      } catch (err) {
        console.error("[model-router] mode of an orchestrator not set at the end of its turn:", err);
      }
    }),
    // A chat that is closed in a turn may never end it.
    server.addHook("agent.close.after", async ({ agent }) => {
      turns.delete(agent.id);
    }),
  ];
  return () => {
    for (const stop of stops) stop();
    turns.clear();
  };
}
