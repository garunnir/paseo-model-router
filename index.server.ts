import { execCommand, type PluginServerContext } from "@getpaseo/plugin/server";
import {
  configWrittenSubscription,
  memoryChangedSubscription,
  memoryChangeRpc,
  memoryListRpc,
  pickerModelsSubscription,
  previewRouteRpc,
  rosterSettings,
  routerSettings,
  sendToStaffRpc,
  setCategoryRpc,
  staffRecordRpc,
  staffSpendRpc,
} from "./shared/contracts.ts";
import { isUsable } from "./shared/verdict.ts";
import { startBackgroundJobs } from "./server/background-jobs.ts";
import { addCreateGuard } from "./server/hooks/create-guard.ts";
import { withDisallowedTools } from "./server/hooks/disallowed-tools.ts";
import { addChatMove } from "./server/hooks/move-chat.ts";
import { addOrchestratorHold } from "./server/hooks/hold-orchestrator.ts";
import { addSessionOpening } from "./server/hooks/open-session.ts";
import { setCategory } from "./server/hooks/set-category.ts";
import { withSilentTools } from "./server/hooks/silent-tools.ts";
import { createMemoryStore } from "./server/memory/memory-store.ts";
import { changeMemory, listMemory } from "./server/memory/memory-rpcs.ts";
import { CREATED_MODEL_KEY } from "./server/model-rules.ts";
import { watchConfig } from "./server/paseo/config-watch.ts";
import { fetchDaemonState } from "./server/paseo/daemon-state.ts";
import { createSettingsCache } from "./server/paseo/settings-cache.ts";
import { sendWithProfile } from "./server/paseo/switch-provider.ts";
import { startPickerSync } from "./server/picker/picker-sync.ts";
import { previewRoute } from "./server/preview.ts";
import { evaluateAllCategories, rowsForAnyWork } from "./server/routing/profile-rows.ts";
import { readMonths } from "./server/staff/month-record.ts";
import { spendReport } from "./server/usage/opencode-spend.ts";

export default function contribute(server: PluginServerContext) {
  const policyStore = server.registerSettings(routerSettings);
  const policy = createSettingsCache(policyStore);
  const roster = createSettingsCache(server.registerSettings(rosterSettings));

  server.handle(previewRouteRpc, (input, { paseo }) => previewRoute(policy, paseo, Boolean(input.refresh)));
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
    return sendWithProfile({ agentId, profile: row.profile, text, messageId });
  });

  server.handle(setCategoryRpc, ({ agentId, category }, { paseo }) => setCategory(paseo, agentId, category));
  server.handle(staffRecordRpc, () => readMonths());
  server.handle(staffSpendRpc, async (_input, { paseo }) => spendReport((await paseo.config.get()).config.agentProfiles ?? [], execCommand));

  const memory = createMemoryStore();
  server.handle(memoryListRpc, (_input, { paseo }) => listMemory(memory, paseo));
  server.handle(memoryChangeRpc, (input, { paseo }) => changeMemory(memory, paseo, input));
  server.handle(memoryChangedSubscription, (_input, { push, signal }) => {
    signal.addEventListener("abort", memory.subscribe(() => void push({}).catch(() => {})), { once: true });
  });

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

  const stops = [
    addSessionOpening(server, policy, roster, memory),
    // The order of these four counts: a reroute may have changed the model, the provider, its mode and its options.
    addCreateGuard(server, policy),
    server.addHook("agent.create.before", async ({ request }) => {
      if (request.config.internal === true || !request.config.model) return;
      return { ...request, metadata: { ...(request.metadata ?? {}), [CREATED_MODEL_KEY]: request.config.model } };
    }),
    server.addHook("agent.create.before", async ({ request }) => withDisallowedTools(request)),
    server.addHook("agent.create.before", async ({ request }) => withSilentTools(request)),
    // Before the move of a chat, which can wait long for the usage: hooks of one event run one after the other.
    addOrchestratorHold(server),
    addChatMove(server, policy),
    startBackgroundJobs(),
    policyStore.subscribe(() => pickerSync.changed()),
    stopConfigWatch,
    pickerSync.stop,
    policy.stop,
    roster.stop,
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
