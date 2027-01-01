import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  configWrittenSubscription,
  pickerModelsSubscription,
  previewRouteRpc,
  rosterSettings,
  routerSettings,
  sendToStaffRpc,
  setCategoryRpc,
  setUrgentRpc,
  staffRecordRpc,
  staffSpendRpc,
  urgentChangedSubscription,
} from "../shared/contracts.ts";
import { isUsable } from "../shared/verdict.ts";
import { addCreateGuard } from "./hooks/create-guard.ts";
import { withDisallowedTools } from "./hooks/disallowed-tools.ts";
import { addChatMove, createChatMove } from "./hooks/move-chat.ts";
import { addWaitingMove } from "./hooks/move-waiting.ts";
import { addOrchestratorHold } from "./hooks/hold-orchestrator.ts";
import { addSessionOpening } from "./hooks/open-session.ts";
import { setCategory } from "./hooks/set-category.ts";
import { withSilentTools } from "./hooks/silent-tools.ts";
import { answerPlugins } from "./for-plugins.ts";
import { outside } from "./outside.ts";
import { watchConfig } from "./paseo/config-watch.ts";
import { fetchDaemonState } from "./paseo/daemon-state.ts";
import { createSettingsCache } from "./paseo/settings-cache.ts";
import { sendWithProfile } from "./paseo/switch-provider.ts";
import { startPickerSync } from "./picker/picker-sync.ts";
import { previewRoute } from "./preview.ts";
import { evaluateAllCategories, rowsForAnyWork } from "./routing/profile-rows.ts";
import { readMonths } from "./staff/month-record.ts";
import { setUrgent, watchUrgent } from "./urgent/mobilize.ts";
import { createUrgentStore } from "./urgent/urgent-store.ts";
import { spendReport } from "./usage/opencode-spend.ts";
import { createSharedUsage } from "./usage/shared-usage.ts";

/** All of the plugin but the work that only needs a clock (`background-jobs.ts`). Returns stop(). */
export function startPlugin(server: PluginServerContext) {
  const policyStore = server.registerSettings(routerSettings);
  const policy = createSettingsCache(policyStore);
  const roster = createSettingsCache(server.registerSettings(rosterSettings));
  const urgent = createUrgentStore(outside().paseoHome);
  const usage = createSharedUsage();

  answerPlugins(server, usage);
  server.handle(previewRouteRpc, (input, { paseo }) => previewRoute(policy, urgent, usage, paseo, Boolean(input.refresh)));
  server.handle(sendToStaffRpc, async ({ agentId, profileId, text, messageId }, { paseo }) => {
    const saved = async () => {
      const settings = await policy.read();
      if (!settings) throw new Error("라우터 설정을 읽지 못해 보내지 않았습니다.");
      return settings;
    };
    await saved();
    const { profiles, disabledProviders, usage } = await fetchDaemonState(paseo);
    // Read again after the wait: the profile may have been switched off meanwhile.
    const settings = await saved();
    const row = rowsForAnyWork(evaluateAllCategories(profiles, disabledProviders, usage, settings)).find((r) => r.profile.id === profileId);
    if (!row || !isUsable(row)) throw new Error("이 프로필은 지금 쓸 수 없습니다.");
    return sendWithProfile({ paseo, agentId, profile: row.profile, text, messageId });
  });

  server.handle(setUrgentRpc, (input, { paseo }) => setUrgent({ urgent, policy, paseo }, input));
  server.handle(urgentChangedSubscription, (_input, { push, signal }) => {
    signal.addEventListener("abort", urgent.subscribe(() => void push({}).catch(() => {})), { once: true });
  });
  server.handle(setCategoryRpc, ({ agentId, category }, { paseo }) => setCategory(paseo, agentId, category));
  server.handle(staffRecordRpc, () => readMonths());
  server.handle(staffSpendRpc, async (_input, { paseo }) => spendReport((await paseo.config.get()).config.agentProfiles ?? [], outside().run));


  const pickerSync = startPickerSync(async () => (await policy.read())?.profileModelsOnly ?? null);
  const configListeners = new Set<() => void>([pickerSync.changed]);
  const stopConfigWatch = watchConfig(() => configListeners.forEach((listener) => listener()));
  server.handle(configWrittenSubscription, (_input, { push, signal }) => {
    const tell = () => void push({}).catch(() => {});
    configListeners.add(tell);
    signal.addEventListener("abort", () => configListeners.delete(tell), { once: true });
  });
  server.handle(pickerModelsSubscription, (_input, { push, signal }) => {
    signal.addEventListener("abort", pickerSync.subscribe((models) => void push({ models }).catch(() => {})), { once: true });
  });

  const moveChat = createChatMove(server, policy, urgent);
  const stops = [
    addSessionOpening(server, policy, roster, urgent, usage),
    // The order of these four counts: a reroute may have changed the model, the provider, its mode and its options.
    addCreateGuard(server, policy, urgent),
    server.addHook("agent.create.before", async ({ request }) => {
      if (request.config.internal === true || !request.config.model) return;
      return { ...request, metadata: { ...(request.metadata ?? {}), "model-router.createdModel": request.config.model } };
    }),
    server.addHook("agent.create.before", async ({ request }) => withDisallowedTools(request)),
    server.addHook("agent.create.before", async ({ request }) => withSilentTools(request)),
    // Before the move of a chat, which can wait long for the usage: hooks of one event run one after the other.
    addOrchestratorHold(server),
    addChatMove(server, moveChat),
    addWaitingMove(policyStore, policy, moveChat),
    policyStore.subscribe(() => pickerSync.changed()),
    stopConfigWatch,
    // It needs the policy and the store above, so it is not among the background jobs.
    watchUrgent(urgent, policy),
    pickerSync.stop,
    policy.stop,
    roster.stop,
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
