// Keeps the orchestrator of a work from doing its units, whatever the provider (`work/hold.ts`). A chat is held while its
// record names it the orchestrator of a work, that work's page is there, and the chat is in a mode that asks. All three are
// read at each event and none is kept here. When anything fails, the request stays for the user to answer.

import type { PluginHookAgent, PluginServerContext } from "@getpaseo/plugin/server";
import type { PaseoApi } from "@getpaseo/client";
import { orchestratedWork } from "../../shared/session-category.ts";
import { withDaemon } from "../paseo/daemon-client.ts";
import { pluginDir } from "../paseo/plugin-dir.ts";
import { holdAnswer, isAsking, modeToHold } from "../work/hold.ts";
import { workIsOpen } from "../work/work-pages.ts";

type SetMode = (agentId: string, mode: string, provider: string) => Promise<unknown>;

/** The plugin API cannot change a mode. Refused when the chat has gone to another provider meanwhile. */
const setModeInDaemon: SetMode = (agentId, mode, provider) =>
  withDaemon("model-router-hold", (daemon) => daemon.setAgentMode(agentId, mode, { expectedProvider: provider }));

/** The record of a chat that orchestrates an open work, null for any other. */
async function orchestrator(agent: PluginHookAgent, paseo: PaseoApi) {
  const live = (await paseo.agents.ref(agent.id).refresh())?.agent;
  if (!live || live.archivedAt) return null;
  const work = orchestratedWork({ background: agent.background, labels: live.labels, metadata: live.metadata });
  return work && (await workIsOpen(pluginDir(), work)) ? live : null;
}

export function addOrchestratorHold(server: PluginServerContext, setMode: SetMode = setModeInDaemon): () => void {
  const stops = [
    server.addHook("agent.permission.before", async ({ agent, request }, { paseo }) => {
      try {
        const response = holdAnswer(request);
        if (!response) return;
        const live = await orchestrator(agent, paseo);
        // In another mode the user has raised it by hand, which frees the chat until the turn ends.
        if (!live || !isAsking(agent.provider, live.currentModeId)) return;
        await paseo.agents.ref(agent.id).respondToPermission({ requestId: request.id, response });
      } catch (err) {
        console.error("[model-router] request of an orchestrator left to the user:", err);
      }
    }),
    // The one place that lowers the mode: after the turn that wrote the page, a mode raised by hand or by another agent, and
    // a move to another provider. During a turn some providers refuse the change; one that fails is made after the next turn.
    server.addHook("agent.turn.after", async ({ agent }, { paseo }) => {
      try {
        const live = await orchestrator(agent, paseo);
        const mode = live && modeToHold(agent.provider, live.currentModeId);
        if (mode) await setMode(agent.id, mode, agent.provider);
      } catch (err) {
        console.error("[model-router] orchestrator not held until its next turn ends:", err);
      }
    }),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
