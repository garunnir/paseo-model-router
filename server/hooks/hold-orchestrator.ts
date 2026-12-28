// Recheck the live category, workspace, page and mode at each event. A successful end may restore the profile
// mode only for that chat, turn and workspace. No mode is saved. The last read is after reaching the daemon.

import type { PluginHookAgent, PluginServerContext } from "@getpaseo/plugin/server";
import type { PaseoApi } from "@getpaseo/client";
import { labeledReadOnly, pageWorkspace, type SessionFacts } from "../../shared/session-category.ts";
import { readConfigFile } from "../paseo/config-file.ts";
import { withDaemon } from "../paseo/daemon-client.ts";
import { readOnlyModeForProvider } from "../routing/provider-traits.ts";
import { holdAnswer, isAsking, modeToHold } from "../work/hold.ts";
import { workIsOpen } from "../work/work-pages.ts";

export function isHeld(session: SessionFacts): boolean {
  const workspaceId = pageWorkspace(session);
  return workspaceId !== null && workIsOpen(workspaceId);
}

async function readChat(agent: PluginHookAgent, paseo: PaseoApi) {
  const live = (await paseo.agents.ref(agent.id).refresh())?.agent;
  if (!live || live.archivedAt) return null;
  const workspaceId = pageWorkspace({ ...live, background: agent.background });
  return workspaceId ? { live, workspaceId } : null;
}
type Chat = NonNullable<Awaited<ReturnType<typeof readChat>>>;

/** An open session may still have the tool after its category or workspace has changed. */
export async function pageCaller(agent: PluginHookAgent, paseo: PaseoApi): Promise<Chat> {
  const chat = await readChat(agent, paseo);
  if (!chat || chat.workspaceId !== agent.workspaceId) throw new Error("only an active orche session in this workspace can use work_page");
  return chat;
}

function canRestore({ live }: Chat): boolean {
  const asking = modeToHold(live.provider, null);
  return !labeledReadOnly(live) && asking !== null && live.currentModeId === asking;
}

interface Turn {
  id: string;
  endedWorkspace?: string;
}
const turns = new Map<string, Turn>();

/** Capture the turn before waiting. A late deletion must never authorize a different turn. */
export async function endWork(agent: PluginHookAgent, paseo: PaseoApi, deletePage: (workspaceId: string) => Promise<void>): Promise<void> {
  const turn = turns.get(agent.id);
  const chat = await pageCaller(agent, paseo);
  const held = canRestore(chat);
  await deletePage(chat.workspaceId);
  if (turn && held) turn.endedWorkspace = chat.workspaceId;
}

/** Null = the chat keeps its mode. The profiles are read for a raising alone: a chat is held whether they can be read or not. */
function modeToSet(chat: Chat, endedWorkspace: string | undefined): string | null {
  const { provider, model, currentModeId } = chat.live;
  if (workIsOpen(chat.workspaceId)) return modeToHold(provider, currentModeId);
  if (chat.workspaceId !== endedWorkspace || !canRestore(chat)) return null;
  const config = readConfigFile();
  if (!config) throw new Error("the profiles cannot be read from Paseo's config.json");
  const modes = new Set(config.profiles.filter((profile) => profile.provider === provider && profile.model === (model ?? null)).map(({ modeId }) => modeId));
  const [mode = null] = modes;
  return modes.size === 1 && mode !== currentModeId ? mode : null;
}

/** The plugin API cannot change a mode, so the daemon is asked, which refuses when the chat has gone to another provider meanwhile. */
async function setModeByRule(agent: PluginHookAgent, endedWorkspace: string | undefined, paseo: PaseoApi, connect: typeof withDaemon): Promise<void> {
  const decide = async () => {
    const chat = await readChat(agent, paseo);
    const mode = chat && modeToSet(chat, endedWorkspace);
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
        if (!chat || !workIsOpen(chat.workspaceId) || !isAsking(chat.live.provider, chat.live.currentModeId)) return;
        // A hold can deny edits but must not approve delegation on behalf of a read-only session.
        const { provider, currentModeId } = chat.live;
        if (response.behavior === "allow" && (labeledReadOnly(chat.live) || currentModeId === readOnlyModeForProvider(provider, null, false))) return;
        await paseo.agents.ref(agent.id).respondToPermission({ requestId: request.id, response });
      } catch (err) {
        console.error("[model-router] request of an orchestrator left to the user:", err);
      }
    }),
    server.addHook("agent.turn.before", async ({ agent, turnId }) => {
      if (turnId === null) turns.delete(agent.id);
      else turns.set(agent.id, { id: turnId });
    }),
    // After the turn that wrote the page or ended the work, and after one in a mode that was raised by hand or by another
    // agent. During a turn some providers refuse the change: a lowering is then made after the next turn, a raising never.
    // Paseo does not wait for this before it starts a turn that was queued.
    server.addHook("agent.turn.after", async ({ agent, turnId }, { paseo }) => {
      const turn = turns.get(agent.id);
      const its = turn?.id === turnId ? turn : undefined;
      if (its) turns.delete(agent.id);
      try {
        await setModeByRule(agent, its?.endedWorkspace, paseo, connect);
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
