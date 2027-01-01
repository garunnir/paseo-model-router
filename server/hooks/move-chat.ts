// Moves a chat of the user's to another model, in the same chat: Paseo gives the new provider the chat's history. After a
// turn when the quota pool is at or below its floor or refused the turn (`usage/limit-error.ts`), or nobody may work with
// the model any more; for the latter also while the chat only waits for agents it handed work to (`move-waiting.ts`),
// whose reports would wake it on that model.

import type { PaseoApi } from "@getpaseo/client";
import type { PluginHookAgent, PluginServerContext } from "@getpaseo/plugin/server";
import type { RouterSettings } from "../../shared/policy.ts";
import { quotaPoolKey } from "../../shared/quota-pools.ts";
import { movesByItself } from "../../shared/rollover-claim.ts";
import { hasBackgroundWork, isWorking, labeledReadOnly, sessionAudience, sessionCategory, waitsForAgents } from "../../shared/session-category.ts";
import { type DaemonState, fetchDaemonState } from "../paseo/daemon-state.ts";
import type { SettingsCache } from "../paseo/settings-cache.ts";
import { sendWithProfile } from "../paseo/switch-provider.ts";
import { isQuotaCause, planReroute, type RerouteCause } from "../routing/reroute.ts";
import { isLimitError, resetSpanMs } from "../usage/limit-error.ts";
import { endWhenSpent } from "../urgent/mobilize.ts";
import type { UrgentStore } from "../urgent/urgent-store.ts";
import { projectId } from "../work/work-pages.ts";
import { isHeld } from "./hold-orchestrator.ts";

const USAGE_REFRESH_MIN_MS = 5 * 60 * 1000;
/** A pool that refused a chat does not get it back this long, or as long as the refusal named, whatever its usage says, or two such pools would pass it to and fro. */
const REFUSED_MS = 60 * 60 * 1000;

type ChatRecord = NonNullable<Awaited<ReturnType<ReturnType<PaseoApi["agents"]["ref"]>["refresh"]>>>["agent"];
/** What is known of the chat beforehand; everything else is read from its live record. */
export type ChatToMove = Pick<PluginHookAgent, "id" | "provider" | "workspaceId" | "cwd" | "background">;
/**
 * `turn-end`: a floor counts too. `limit-hit`: so does the turn itself, which the provider refused for want of quota.
 * `waiting`: only a model nobody may work with, and only while the chat waits for its agents. `refusedMs` = how long, as the refusal says.
 */
export type MoveChat = (paseo: PaseoApi, agent: ChatToMove, when: "turn-end" | "limit-hit" | "waiting", refusedMs?: number | null) => Promise<void>;

/** Whether a chat only waits for agents it handed work to. Work of its own would end with the session it is moved from. */
export const onlyWaits = (chat: ChatRecord): boolean =>
  !isWorking(chat) && chat.pendingPermissions.length === 0 && waitsForAgents(chat) && !hasBackgroundWork(chat);

/** What the user reads for a cause; a floor says itself. */
const CAUSE_TEXT: Partial<Record<RerouteCause["kind"], string>> = {
  off: "라우터에서 꺼짐",
  "provider-disabled": "Paseo에서 꺼진 제공자",
  "provider-blocked": "차단된 제공자",
  "limit-hit": "사용 한도에 걸림",
};
const textOf = ({ kind, summary }: RerouteCause) => CAUSE_TEXT[kind] ?? summary;

/** The one mover of chats: its callers share which chats are being moved, so none is moved twice. */
export function createChatMove(
  server: Pick<PluginServerContext, "notifications">,
  policy: SettingsCache<RouterSettings>,
  urgent: UrgentStore,
  send: typeof sendWithProfile = sendWithProfile,
): MoveChat {
  const handingOver = new Set<string>();
  const noTargetNotified = new Set<string>();
  /** Per chat, the pools that refused it since its last turn that did not fail for that, and until when. */
  const refusedBy = new Map<string, Map<string, number>>();
  let lastUsageRefreshMs = 0;

  return async (paseo, agent, when, refusedMs) => {
    // The notice of a move opens the chat in its workspace.
    if (!agent.workspaceId) return;
    if (handingOver.has(agent.id)) return;

    // Claimed before the first wait, or a second turn end could slip in.
    handingOver.add(agent.id);
    try {
      // The policy as saved now, while it has chats moved. Fail closed: no move when it cannot be read.
      const moving = async () => {
        const settings = await policy.read();
        return settings?.midSessionSwitch === "handover" ? settings : null;
      };
      if (!(await moving())) return;

      const ref = paseo.agents.ref(agent.id);
      /** Null when the chat may not be moved as it is now, moves by itself, or has gone to another provider. */
      const readMovable = async () => {
        const live = (await ref.refresh().catch(() => null))?.agent;
        if (!live || live.status === "running" || live.activeTurn || live.archivedAt || live.provider !== agent.provider) return null;
        if (sessionAudience({ background: agent.background, labels: live.labels }) !== "root" || movesByItself(live, Date.now())) return null;
        return when === "waiting" && !onlyWaits(live) ? null : live;
      };
      const project = await projectId(agent.cwd);
      const live = await readMovable();
      if (!live) return;
      const model = live.model ?? null;

      if (when === "turn-end") refusedBy.delete(agent.id);
      if (when === "limit-hit") {
        const recent = [...(refusedBy.get(agent.id) ?? [])].filter(([, until]) => Date.now() < until);
        refusedBy.set(agent.id, new Map(recent).set(quotaPoolKey(agent.provider, model), Date.now() + (refusedMs ?? REFUSED_MS)));
      }
      const refusedPools = new Set(refusedBy.get(agent.id)?.keys());

      // Refresh manual usage sources (Antigravity) at most every 5 min when the current agent is
      // Antigravity or when a non-Antigravity agent is violated and may fall back to Antigravity.
      // A refused turn shows that the usage at hand is wrong, so that one is always read anew.
      const canRefresh = () => Date.now() - lastUsageRefreshMs > USAGE_REFRESH_MIN_MS;
      const isAgy = agent.provider.toLowerCase() === "antigravity";
      const refreshed = when === "limit-hit" || (isAgy && canRefresh());
      if (refreshed) lastUsageRefreshMs = Date.now();
      // The chat goes to a profile of its own category. The policy is read here, after the wait for the usage, not when
      // the turn ended: the user may have switched a profile, or the moving, off meanwhile.
      const planFrom = async (state: DaemonState, chat: ChatRecord) => {
        const settings = await moving();
        return (
          settings &&
          planReroute({
            profiles: state.profiles,
            disabledProviders: state.disabledProviders,
            usage: state.usage,
            settings,
            provider: agent.provider,
            model,
            floor: when !== "waiting",
            refusedPools,
            requireOtherPool: true,
            requireModel: true,
            readOnly: chat.currentModeId === "plan" || labeledReadOnly(chat),
            asks: isHeld({ ...chat, background: agent.background }, project),
            category: sessionCategory(chat),
            urgentPool: urgent.pool(),
          })
        );
      };

      const fetchState = async (refresh: boolean) => {
        const seen = await urgent.read();
        const state = await fetchDaemonState(paseo, refresh);
        const settings = await moving();
        if (settings) void endWhenSpent(urgent, seen, state, settings);
        return state;
      };
      let state = await fetchState(refreshed);
      let plan = await planFrom(state, live);
      if (plan && plan.kind !== "ok" && !refreshed && canRefresh()) {
        lastUsageRefreshMs = Date.now();
        state = await fetchState(true);
        plan = await planFrom(state, live);
      }
      if (!plan) return;

      if (plan.kind === "ok") {
        // While it waits nobody asked about the floor, which may be what the user was told of.
        if (when === "turn-end") noTargetNotified.delete(agent.id);
        return;
      }

      const fromLabel = `${agent.provider}/${model ?? "default"}`;

      if (plan.kind === "no-target") {
        if (!noTargetNotified.has(agent.id)) {
          noTargetNotified.add(agent.id);
          const nobody = isQuotaCause(plan.cause.kind) ? "다른 할당량 풀에 여유 있는 모델이 없어" : "넘겨받을 수 있는 모델이 없어";
          await server.notifications.send({
            title: "Model Router: 넘겨줄 모델 없음",
            body: `${fromLabel} (${textOf(plan.cause)}). ${nobody} 그대로 둡니다.`,
            key: `handover-none-${agent.id}`,
            open: { type: "agent", agentId: agent.id },
          });
        }
        return;
      }

      // Reading the usage can take seconds: the user may have gone on or picked another model by now.
      const still = await readMovable();
      if (!still || (still.model ?? null) !== model) return;
      // Or saved the policy while that was asked. Planned again from the usage at hand: nothing waits between this
      // read of the policy and the send.
      const move = await planFrom(state, still);
      if (move?.kind !== "move") return;

      const { target, cause } = move;
      const toLabel = `${target.name} (${target.provider}/${target.model})`;
      const why =
        cause.kind === "limit-hit" ? "its provider refused the last turn" : cause.kind === "at-floor" ? "of its quota floor" : "that model may not be used any more";
      const waiting = waitsForAgents(still)
        ? " Agents this chat handed work to are still running and will report back here: do not redo or restart their work, and if nothing else is left to do, say so in one line and wait for them."
        : "";
      const moved = await send({
        paseo,
        agentId: agent.id,
        profile: target,
        text: `Model Router: this chat moved from ${fromLabel} to you because ${why} (${cause.summary}). Continue where it left off, and check the working tree before redoing anything.${waiting} If the last turn already finished the work, say so in one line and wait for the user. Reply in the user's language.`,
        messageId: `model-router-move-${agent.id}-${Date.now()}`,
      });
      if (moved.status === "refused") throw new Error(moved.error);
      noTargetNotified.delete(agent.id);

      await server.notifications.send({
        title: "Model Router: 모델 전환",
        body: `${fromLabel} (${textOf(cause)}) → ${toLabel}, 같은 대화에서 이어갑니다.`,
        key: `handover-${agent.id}`,
        open: { type: "agent", agentId: agent.id },
      });
    } catch (err) {
      console.error("[model-router] mid-session move failed:", err);
    } finally {
      handingOver.delete(agent.id);
    }
  };
}

export const addChatMove = (server: PluginServerContext, moveChat: MoveChat): (() => void) =>
  server.addHook("agent.turn.after", async ({ agent, outcome }, { paseo }) => {
    if (outcome.kind === "canceled") return;
    if (outcome.kind === "failed" && isLimitError(outcome.error)) await moveChat(paseo, agent, "limit-hit", resetSpanMs(outcome.error.message));
    else await moveChat(paseo, agent, "turn-end");
  });
