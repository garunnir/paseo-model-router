// Keeps the orchestrator of a work from doing its units, whatever the provider (`work/hold.ts`). A chat is held while its
// record names it the orchestrator of a work, that work's page is there, and the chat is in a mode that asks. All three are
// read at each event and none is kept here. When anything fails, the request stays for the user to answer.
//
// The chat that ends its work leaves the asking mode when that turn ends. No mode is ever saved for it:
// - It gets the mode of the user's profile for its provider and model, as the profiles say then, or stays as it is.
// - Only in memory, and only for the chat that called `end` on the work it is held for, it is noted that it did
//   (`endedWork`). Its next turn end takes the note, used or not; a reload loses it, and the chat goes on asking.
// - Whether the page is still gone, the chat still that work's and still in the very mode the hold sets is read with
//   nothing but the change itself to follow.

import type { PluginHookAgent, PluginServerContext } from "@getpaseo/plugin/server";
import type { PaseoApi } from "@getpaseo/client";
import { orchestratedWork, type SessionFacts } from "../../shared/session-category.ts";
import { withDaemon } from "../paseo/daemon-client.ts";
import { pluginDir } from "../paseo/plugin-dir.ts";
import { holdAnswer, isAsking, modeToHold } from "../work/hold.ts";
import { workIsOpen } from "../work/work-pages.ts";

interface ModeChange { mode: string; provider: string }
/** `decide` is asked once the daemon is reached, which can take seconds; null = no change. */
type SetMode = (agentId: string, decide: () => Promise<ModeChange | null>) => Promise<unknown>;

/** The plugin API cannot change a mode. Refused when the chat has gone to another provider meanwhile. */
const setModeInDaemon: SetMode = (agentId, decide) =>
  withDaemon("model-router-hold", async (daemon) => {
    const change = await decide();
    if (change) await daemon.setAgentMode(agentId, change.mode, { expectedProvider: change.provider });
  });

/** Whether the session orchestrates a work whose page is there. Throws when that cannot be told. */
export async function isHeld(session: SessionFacts): Promise<boolean> {
  const work = orchestratedWork(session);
  return work !== null && workIsOpen(pluginDir(), work);
}

type Chat = Pick<PluginHookAgent, "id" | "background">;

/** The record of a chat and the work it orchestrates, if any; null when it is archived or has no record. */
async function readChat(agent: Chat, paseo: PaseoApi) {
  const live = (await paseo.agents.ref(agent.id).refresh())?.agent;
  if (!live || live.archivedAt) return null;
  return { live, work: orchestratedWork({ background: agent.background, labels: live.labels, metadata: live.metadata }) };
}

/** The record of a held chat, null for any other. */
async function heldChat(agent: Chat, paseo: PaseoApi) {
  const chat = await readChat(agent, paseo);
  return chat?.work && (await workIsOpen(pluginDir(), chat.work)) ? chat.live : null;
}

const endedWork = new Map<string, string>();

type AgentRecord = NonNullable<Awaited<ReturnType<typeof readChat>>>["live"];
type Profiles = NonNullable<Awaited<ReturnType<PaseoApi["config"]["get"]>>["config"]["agentProfiles"]>;

/** The mode for a chat whose work is over, or why it keeps the one it has. */
function modeAfterWork({ provider, model, currentModeId }: AgentRecord, profiles: Profiles): { mode: string } | { why: string } {
  if (!isAsking(provider, currentModeId) || currentModeId !== modeToHold(provider, null)) return { why: "it is not the one the hold sets" };
  const own = profiles.filter((profile) => profile.provider === provider && (profile.model ?? null) === (model ?? null));
  if (own.length === 0) return { why: "the user has no profile for its provider and model" };
  const mode = own[0]?.modeId;
  if (!mode || own.some((profile) => profile.modeId !== mode)) return { why: "the user's profiles for its provider and model do not name one mode" };
  return mode === currentModeId ? { why: "it is the one of its profile" } : { mode };
}

/** For the chat that has just ended this work, its page being deleted. Answers what becomes of its mode; never throws, as the work is over. */
export async function letGo(agent: Chat, work: string, paseo: PaseoApi): Promise<string> {
  const stays = (why: string) => `The mode of this chat stays as it is, until the user changes it in the composer: ${why}.`;
  try {
    const chat = await readChat(agent, paseo);
    if (chat?.work !== work) return stays("it was not held for this work");
    const after = modeAfterWork(chat.live, (await paseo.config.get()).config.agentProfiles ?? []);
    if ("why" in after) return stays(after.why);
    endedWork.set(agent.id, work);
    return `When this turn ends, this chat gets the mode of its profile, ${after.mode}.`;
  } catch (err) {
    console.error("[model-router] orchestrator whose work is over goes on asking:", err);
    return stays("what it should be could not be read");
  }
}

async function changeAfterWork(agent: Chat, work: string, paseo: PaseoApi): Promise<ModeChange | null> {
  const { config } = await paseo.config.get();
  const [chat, isOpen] = await Promise.all([readChat(agent, paseo), workIsOpen(pluginDir(), work)]);
  if (chat?.work !== work || isOpen) return null;
  const after = modeAfterWork(chat.live, config.agentProfiles ?? []);
  return "mode" in after ? { mode: after.mode, provider: chat.live.provider } : null;
}

export function addOrchestratorHold(server: PluginServerContext, setMode: SetMode = setModeInDaemon): () => void {
  const stops = [
    server.addHook("agent.permission.before", async ({ agent, request }, { paseo }) => {
      try {
        const response = holdAnswer(request);
        if (!response) return;
        const live = await heldChat(agent, paseo);
        // In another mode the user has raised it by hand, which frees the chat until the turn ends.
        if (!live || !isAsking(live.provider, live.currentModeId)) return;
        await paseo.agents.ref(agent.id).respondToPermission({ requestId: request.id, response });
      } catch (err) {
        console.error("[model-router] request of an orchestrator left to the user:", err);
      }
    }),
    // The one place that lowers the mode: after the turn that wrote the page, and after one in a mode that was raised by hand
    // or by another agent. During a turn some providers refuse the change; one that fails is made after the next turn.
    // Paseo does not wait for this before it starts a turn that was queued.
    server.addHook("agent.turn.after", async ({ agent }, { paseo }) => {
      const ended = endedWork.get(agent.id);
      endedWork.delete(agent.id);
      try {
        const live = await heldChat(agent, paseo);
        const mode = live && modeToHold(live.provider, live.currentModeId);
        if (mode) await setMode(agent.id, async () => ({ mode, provider: live.provider }));
        if (live) return;
      } catch (err) {
        console.error("[model-router] orchestrator not held until its next turn ends:", err);
        return;
      }
      if (ended === undefined) return;
      try {
        await setMode(agent.id, () => changeAfterWork(agent, ended, paseo));
      } catch (err) {
        console.error("[model-router] orchestrator whose work is over goes on asking:", err);
      }
    }),
  ];
  return () => {
    for (const stop of stops) stop();
    endedWork.clear();
  };
}
