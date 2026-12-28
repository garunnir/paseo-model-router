// Mid-session move: after a turn, a chat of the user's whose quota pool is at or below its floor goes on in another
// pool, in the same chat. Paseo gives the new provider the chat's history.

import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { RouterSettings } from "../../shared/policy.ts";
import { labeledReadOnly, sessionAudience, sessionCategory } from "../../shared/session-category.ts";
import { type DaemonState, fetchDaemonState } from "../paseo/daemon-state.ts";
import type { SettingsCache } from "../paseo/settings-cache.ts";
import { sendWithProfile } from "../paseo/switch-provider.ts";
import { planReroute } from "../routing/reroute.ts";
import { projectId } from "../work/work-pages.ts";
import { isHeld } from "./hold-orchestrator.ts";

const USAGE_REFRESH_MIN_MS = 5 * 60 * 1000;

export function addChatMove(
  server: PluginServerContext,
  policy: SettingsCache<RouterSettings>,
  send: typeof sendWithProfile = sendWithProfile,
): () => void {
  const handingOver = new Set<string>();
  const noTargetNotified = new Set<string>();
  let lastUsageRefreshMs = 0;

  return server.addHook("agent.turn.after", async ({ agent, outcome }, { paseo }) => {
    if (outcome.kind === "canceled") return;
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
      const readIdle = async () => {
        const live = (await ref.refresh().catch(() => null))?.agent;
        return live && live.status !== "running" && !live.activeTurn && !live.archivedAt ? live : null;
      };
      const project = await projectId(agent.cwd);
      const live = await readIdle();
      if (!live || sessionAudience({ background: agent.background, labels: live.labels }) !== "root") return;
      const model = live.model ?? null;

      // Refresh manual usage sources (Antigravity) at most every 5 min when the current agent is
      // Antigravity or when a non-Antigravity agent is violated and may fall back to Antigravity.
      const canRefresh = () => Date.now() - lastUsageRefreshMs > USAGE_REFRESH_MIN_MS;
      const isAgy = agent.provider.toLowerCase() === "antigravity";
      const refreshed = isAgy && canRefresh();
      if (refreshed) lastUsageRefreshMs = Date.now();
      // The chat goes to a profile of its own category. The policy is read here, after the wait for the usage, not when
      // the turn ended: the user may have switched a profile, or the moving, off meanwhile.
      const planFrom = async (state: DaemonState, chat: typeof live) => {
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
            requireOtherPool: true,
            requireModel: true,
            readOnly: chat.currentModeId === "plan" || labeledReadOnly(chat),
            asks: isHeld({ ...chat, background: agent.background }, project),
            category: sessionCategory(chat),
          })
        );
      };

      let state = await fetchDaemonState(paseo, refreshed);
      let plan = await planFrom(state, live);
      if (plan && plan.kind !== "ok" && !refreshed && canRefresh()) {
        lastUsageRefreshMs = Date.now();
        state = await fetchDaemonState(paseo, true);
        plan = await planFrom(state, live);
      }
      if (!plan) return;

      if (plan.kind === "ok") {
        noTargetNotified.delete(agent.id);
        return;
      }

      const fromLabel = `${agent.provider}/${model ?? "default"}`;

      if (plan.kind === "no-target") {
        const reason = plan.violation.summary;
        if (!noTargetNotified.has(agent.id)) {
          noTargetNotified.add(agent.id);
          await server.notifications.send({
            title: "Model Router: 넘겨줄 모델 없음",
            body: `${fromLabel} (${reason}). 다른 할당량 풀에 여유 있는 모델이 없어 그대로 둡니다.`,
            key: `handover-none-${agent.id}`,
            open: { type: "agent", agentId: agent.id },
          });
        }
        return;
      }

      // Reading the usage can take seconds: the user may have gone on or picked another model by now.
      const still = await readIdle();
      if (!still || (still.model ?? null) !== model) return;
      // Or saved the policy while that was asked. Planned again from the usage at hand: nothing waits between this
      // read of the policy and the send.
      const move = await planFrom(state, still);
      if (move?.kind !== "move") return;

      const { target } = move;
      const reason = move.violation.summary;
      const toLabel = `${target.name} (${target.provider}/${target.model})`;
      const moved = await send({
        agentId: agent.id,
        profile: target,
        text: `Model Router: this chat moved from ${fromLabel} to you because of its quota floor (${reason}). Continue where it left off, and check the working tree before redoing anything. If the last turn already finished the work, say so in one line and wait for the user. Reply in the user's language.`,
        messageId: `model-router-move-${agent.id}-${Date.now()}`,
      });
      if (moved.status === "refused") throw new Error(moved.error);
      noTargetNotified.delete(agent.id);

      await server.notifications.send({
        title: "Model Router: 모델 전환",
        body: `${fromLabel} (${reason}) → ${toLabel}, 같은 대화에서 이어갑니다.`,
        key: `handover-${agent.id}`,
        open: { type: "agent", agentId: agent.id },
      });
    } catch (err) {
      console.error("[model-router] mid-session move failed:", err);
    } finally {
      handingOver.delete(agent.id);
    }
  });
}
