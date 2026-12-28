// When the policy is saved: a chat that only waits for agents it handed work to is moved at once if nobody may work with its
// model any more. Its turn is over, so the move after a turn would come only once a report has woken it on that model.
// A chat at rest is left to the composer and to its next turn. A quota floor moves nothing here.

import { createPaseoApi, type PaseoApi } from "@getpaseo/client";
import type { RouterSettings } from "../../shared/policy.ts";
import { sessionAudience } from "../../shared/session-category.ts";
import { withDaemon } from "../paseo/daemon-client.ts";
import { fetchDaemonConfig } from "../paseo/daemon-state.ts";
import type { SettingsCache } from "../paseo/settings-cache.ts";
import { unusableModel } from "../routing/profile-rows.ts";
import { type MoveChat, onlyWaits } from "./move-chat.ts";

/** The user presses several switches in a row, and each press is a save. */
export const SETTLE_MS = 3000;
/** The most Paseo gives at once. */
const PAGE_SIZE = 200;

type OpenPaseo = (use: (paseo: PaseoApi) => Promise<void>) => Promise<void>;
/** Outside a hook the plugin is given no API. */
const throughDaemon: OpenPaseo = (use) => withDaemon("model-router-waiting", (daemon) => use(createPaseoApi(daemon)));

type Listed = Awaited<ReturnType<PaseoApi["agents"]["list"]>>["entries"][number]["agent"];

/** Every agent that is not archived, each once. By the time of creation: the order of activity changes between two pages. */
async function listAgents(paseo: PaseoApi): Promise<Listed[]> {
  const agents = new Map<string, Listed>();
  let cursor: string | null = null;
  do {
    const { entries, pageInfo }: Awaited<ReturnType<PaseoApi["agents"]["list"]>> = await paseo.agents.list({
      sort: [{ key: "created_at", direction: "desc" }],
      page: { limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) },
    });
    for (const { agent } of entries) agents.set(agent.id, agent);
    cursor = pageInfo.hasMore ? pageInfo.nextCursor : null;
  } while (cursor);
  return [...agents.values()];
}

/** `store` tells of each save, never of what was saved before the plugin started. */
export function addWaitingMove(
  store: { subscribe(listener: () => void): () => void },
  policy: SettingsCache<RouterSettings>,
  moveChat: MoveChat,
  open: OpenPaseo = throughDaemon,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rounds = Promise.resolve();

  const round = async () => {
    const moving = async () => {
      const settings = await policy.read();
      return !stopped && settings?.midSessionSwitch === "handover" ? settings : null;
    };
    if (!(await moving())) return;
    await open(async (paseo) => {
      const [{ profiles, disabledProviders }, agents] = await Promise.all([fetchDaemonConfig(paseo), listAgents(paseo)]);
      const settings = await moving();
      if (!settings) return;
      const toMove = agents.filter(
        (agent) =>
          agent.workspaceId &&
          !agent.archivedAt &&
          sessionAudience(agent) === "root" &&
          onlyWaits(agent) &&
          unusableModel({ provider: agent.provider, model: agent.model ?? null }, profiles, disabledProviders, settings),
      );
      // One after the other. `moveChat` reads the chat and the policy again before it sends.
      for (const { id, provider, workspaceId = null, cwd, background = false } of toMove) {
        if (stopped) return;
        await moveChat(paseo, { id, provider, workspaceId, cwd, background }, "waiting");
      }
    });
  };

  const unsubscribe = store.subscribe(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      rounds = rounds.then(round).catch((err) => console.error("[model-router] waiting chats not looked at after a save:", err));
    }, SETTLE_MS);
  });
  return () => {
    stopped = true;
    clearTimeout(timer);
    unsubscribe();
  };
}
