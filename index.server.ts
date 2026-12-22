import { defineAgentTool, execCommand, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { createSettingsCache, fetchDaemonState } from "./server/daemon-state.ts";
import { withDisallowedTools } from "./server/disallowed-tools.ts";
import { INTERACTIVE_PROMPT, openAudience, QUEUE_WORKER_LABEL } from "./server/interactive-prompt.ts";
import { CREATED_MODEL_KEY, openingModel, readModelRules } from "./server/model-rules.ts";
import { countMonths, readMonths } from "./server/month-record.ts";
import { startPickerSync, watchConfig } from "./server/picker-models.ts";
import { buildEffectiveRows, computePoolRemaining, planReroute, selectModels } from "./server/router.ts";
import { selectStaff, staffPrompt } from "./server/staff.ts";
import { sendWithProfile } from "./server/switch-provider.ts";
import { RECORDER_SCRIPT, startRepeating } from "./server/usage-recorder.ts";
import {
  configWrittenSubscription,
  pickerModelsSubscription,
  previewRouteRpc,
  rosterSettings,
  routerSettings,
  sendToStaffRpc,
  staffRecordRpc,
} from "./shared/contracts.ts";
import { isUsable } from "./shared/eligibility.ts";
import { DEFAULT_ROUTER_SETTINGS, DelegateRoleSchema } from "./shared/policy.ts";
import type { PreviewSnapshot } from "./shared/route.ts";
import { findStaff } from "./shared/staff/find-staff.ts";
import { EMPTY_ROSTER } from "./shared/staff/roster.ts";
import { staffCard, staffKeys } from "./shared/staff/staff-card.ts";

const USAGE_REFRESH_MIN_MS = 5 * 60 * 1000;

const SYSTEM_PROMPT_HINT =
  "Model Router is active: before creating or delegating to another agent (subagent, advisor, arena, handover, schedule), call `pick_model` to obtain the policy- and quota-approved provider, model, and mode instead of choosing manually.";

export default function contribute(server: PluginServerContext) {
  const settingsStore = server.registerSettings(routerSettings);
  const settingsCache = createSettingsCache(settingsStore, DEFAULT_ROUTER_SETTINGS);
  const rosterCache = createSettingsCache(server.registerSettings(rosterSettings), EMPTY_ROSTER);

  const pickModelTool = defineAgentTool({
    name: "pick_model",
    title: "Pick model",
    description:
      "Select the best available Paseo agent profile (provider, model, modeId, thinkingOptionId) according to Model Router priority, blocked-provider rules, and live quota windows (including Antigravity 3p vs gemini split). Always call this before spawning subagents, advisors, arena candidates, handovers, or schedules.",
    input: z.object({
      role: DelegateRoleSchema.default("primary").describe(
        "primary = main coding/planning; light = faster/lighter tasks; advisor = second opinion preferring a different model family; diverse = distinct models for arena/committee.",
      ),
      count: z
        .number()
        .int()
        .min(1)
        .max(5)
        .default(1)
        .describe("Number of distinct model picks to return (use >1 for arena/committee)."),
      excludeProviders: z
        .array(z.string())
        .optional()
        .describe("Optional provider IDs to exclude for this call."),
      excludeModels: z
        .array(z.string())
        .optional()
        .describe("Optional model IDs or provider/model pairs to exclude for this call."),
      staff: z
        .string()
        .optional()
        .describe(
          "Only when the user assigned the work to an employee by nickname or model name: restricts the pick to that model version ('Opus 5.5'; 'Opus' alone = its newest version). An unknown name returns the current staff list.",
        ),
      refreshUsage: z
        .boolean()
        .optional()
        .describe("Set true to force-refresh manual usage sources (e.g. Antigravity) before choosing."),
      readOnly: z
        .boolean()
        .optional()
        .describe(
          "Set true for read-only auditors/reviewers: forces modeId='plan' on Claude and emits a STRICTLY READ-ONLY + git status guard warning on non-Claude providers.",
        ),
    }),
    async execute(input, context) {
      // Fail closed: the defaults know neither the OFF switches nor which profile is orchestrator only.
      const [settings, roster] = await Promise.all([settingsCache.readReady(), rosterCache.readOrDefault()]);
      if (!settings) {
        return { text: "Model Router could not read its policy, so it picks nobody. Tell the user.", isError: true };
      }
      const [state, callerRefetch] = await Promise.all([
        fetchDaemonState(context.paseo, Boolean(input.refreshUsage)),
        context.paseo.agents
          .ref(context.agent.id)
          .refresh()
          .catch(() => null),
      ]);
      const callerModel = callerRefetch?.agent.model ?? null;
      const cards = staffKeys(roster, state.profiles.map((p) => p.model)).map((key) => staffCard(roster, key));
      const member = input.staff ? findStaff(cards, input.staff) : null;
      if (input.staff && !member) {
        const names = cards.map((c) => (c.nickname ? `${c.nickname} (${c.modelLabel})` : c.modelLabel)).join(", ");
        return { text: `No single employee matches '${input.staff}'. Staff: ${names}.`, isError: true };
      }
      const request = {
        profiles: state.profiles,
        settings,
        disabledProviders: state.disabledProviders,
        usage: state.usage,
        role: input.role,
        count: input.count,
        callerProvider: context.agent.provider,
        callerModel,
        excludeProviders: input.excludeProviders,
        excludeModels: input.excludeModels,
        readOnly: Boolean(input.readOnly),
      };
      const decision = member ? selectStaff(request, member.key) : selectModels(request);

      const summary =
        decision.picks.length > 0
          ? decision.picks
              .map(
                (p, i) =>
                  `${i + 1}. ${p.name} (${p.provider}/${p.model ?? "default"}, mode=${p.modeId ?? "default"}, thinking=${p.thinkingOptionId ?? "default"}) — ${p.reason}`,
              )
              .join("\n")
          : member
            ? `${member.name} (${member.modelLabel}) is not available: ${decision.skipped.map((s) => `${s.name}: ${s.reason}`).join("; ") || "no agent profile runs this model"}. Ask the user before giving the work to someone else.`
            : "No eligible models available under current Model Router policy.";

      const warningBlock =
        decision.warnings.length > 0 ? `\nWarnings: ${decision.warnings.join(" | ")}` : "";

      return {
        text: `${summary}${warningBlock}`,
        structuredContent: decision,
        isError: decision.picks.length === 0,
      };
    },
  });

  server.handle(previewRouteRpc, async (input, { paseo }): Promise<PreviewSnapshot> => {
    const settings = await settingsCache.readOrDefault();
    const state = await fetchDaemonState(paseo, Boolean(input.refresh));
    const nowMs = Date.now();
    const common = {
      profiles: state.profiles,
      disabledProviders: state.disabledProviders,
      usage: state.usage,
      settings,
      nowMs,
    };

    return {
      fetchedAt: new Date(nowMs).toISOString(),
      knownProviders: state.knownProviders,
      disabledProviders: Array.from(state.disabledProviders).sort(),
      effectiveRows: buildEffectiveRows(
        state.profiles,
        state.disabledProviders,
        state.usage,
        settings,
        nowMs,
      ),
      poolRemaining: computePoolRemaining(
        state.knownProviders,
        state.usage,
        settings,
        nowMs,
      ),
      decisions: {
        primary: selectModels({ ...common, role: "primary", count: 1 }),
        light: selectModels({ ...common, role: "light", count: 1 }),
        advisor: selectModels({ ...common, role: "advisor", count: 1 }),
        orchestrator: selectModels({ ...common, role: "orchestrator", count: 1 }),
      },
    };
  });

  server.handle(sendToStaffRpc, async ({ agentId, profileId, text, messageId }, { paseo }) => {
    const settings = await settingsCache.readOrDefault();
    const { profiles, disabledProviders, usage } = await fetchDaemonState(paseo);
    const row = buildEffectiveRows(profiles, disabledProviders, usage, settings).find((r) => r.profile.id === profileId);
    if (!row || !isUsable(row)) throw new Error("이 프로필은 지금 쓸 수 없습니다.");
    return sendWithProfile({ agentId, profile: row.profile, text, messageId });
  });

  server.handle(staffRecordRpc, () => readMonths());

  // Per-model documents go to every session of that model, queue workers and background helpers included.
  const stopModelRules = server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    if (request.purpose === "history") return;
    try {
      const stored = (await paseo.agents.ref(request.agentId).refresh())?.agent ?? null;
      const rules = await readModelRules(openingModel(request, stored));
      if (!rules) return;
      return { ...request, appendSystemPrompt: [...(request.appendSystemPrompt ?? []), rules] };
    } catch (err) {
      // A throw here would stop the session from opening.
      console.error("[model-router] model rules skipped:", err);
      return;
    }
  });

  const stopOpen = server.addHook("agent.open.before", async ({ request }) => {
    const audience = openAudience(request);
    if (audience === "none") return;
    const settings = await settingsCache.readOrDefault();
    const nicknames =
      settings.injectAgentTool && audience === "interactive" ? staffPrompt(await rosterCache.readOrDefault()) : null;
    const extraPrompt = [
      ...(settings.injectSystemPromptHint ? [SYSTEM_PROMPT_HINT] : []),
      ...(audience === "interactive" ? [INTERACTIVE_PROMPT] : []),
      ...(nicknames ? [nicknames] : []),
    ];
    if (!settings.injectAgentTool && extraPrompt.length === 0) return;

    return {
      ...request,
      tools: settings.injectAgentTool ? [...request.tools, pickModelTool] : request.tools,
      appendSystemPrompt:
        extraPrompt.length > 0
          ? [...(request.appendSystemPrompt ?? []), ...extraPrompt]
          : request.appendSystemPrompt,
    };
  });

  const stopCreate = server.addHook("agent.create.before", async ({ request }, { paseo }) => {
    if (request.config.internal === true) return;
    if (request.metadata?.["model-router.bypass"] === true) return;

    const settings = await settingsCache.readOrDefault();
    const reqProvider = request.config.provider.toLowerCase();
    const blocked = new Set(settings.blockedProviders.map((p) => p.toLowerCase()));

    if (blocked.has(reqProvider)) {
      throw new Error(
        `[model-router] Provider '${request.config.provider}' is blocked in Settings → Plugins → Model Router.`,
      );
    }

    if (settings.createGuardMode !== "auto-fallback") return;

    const state = await fetchDaemonState(paseo, false);
    const plan = planReroute({
      profiles: state.profiles,
      disabledProviders: state.disabledProviders,
      usage: state.usage,
      settings,
      provider: request.config.provider,
      model: request.config.model,
      requireOtherPool: false,
      requireModel: false,
      readOnly: request.config.modeId === "plan",
    });
    if (plan.kind !== "move") return;

    const { target, violation } = plan;
    const sameProvider = target.provider.toLowerCase() === reqProvider;
    const {
      featureValues: _oldFeatures,
      providerOptions: oldProviderOptions,
      modeId: oldModeId,
      thinkingOptionId: oldThinkingId,
      ...preservedConfig
    } = request.config;

    return {
      ...request,
      config: {
        ...preservedConfig,
        provider: target.provider as typeof request.config.provider,
        model: target.model ?? undefined,
        modeId: target.modeId ?? (sameProvider ? oldModeId : undefined),
        thinkingOptionId: target.thinkingOptionId ?? (sameProvider ? oldThinkingId : undefined),
        providerOptions: target.options
          ? (target.options as typeof oldProviderOptions)
          : sameProvider
            ? oldProviderOptions
            : undefined,
      },
      metadata: {
        ...(request.metadata ?? {}),
        "model-router.reroutedFrom": `${request.config.provider}/${request.config.model ?? "default"}`,
        "model-router.rerouteReason": violation.summary,
      },
    };
  });

  // Registered after the guard above, so it records the model a reroute ended on.
  const stopCreatedModel = server.addHook("agent.create.before", async ({ request }) => {
    if (request.config.internal === true || !request.config.model) return;
    return { ...request, metadata: { ...(request.metadata ?? {}), [CREATED_MODEL_KEY]: request.config.model } };
  });

  // Also after the guard: a reroute may have changed the provider or replaced its options.
  const stopToolDiet = server.addHook("agent.create.before", async ({ request }) => withDisallowedTools(request));

  // Mid-session switch: after a turn, an interactive root agent whose quota pool is at/below its floor
  // moves on to another pool in the same chat. Paseo gives the new provider the chat's history.
  const handingOver = new Set<string>();
  const noTargetNotified = new Set<string>();
  let lastUsageRefreshMs = 0;

  const stopTurnAfter = server.addHook("agent.turn.after", async ({ agent, outcome }, { paseo }) => {
    if (outcome.kind === "canceled") return;
    if (agent.background || agent.parentAgentId || !agent.workspaceId) return;
    if (handingOver.has(agent.id)) return;

    // Fail closed: do not move chats if settings failed to load.
    const settings = await settingsCache.readReady();
    if (!settings || settings.midSessionSwitch !== "handover") return;

    handingOver.add(agent.id);
    try {
      const ref = paseo.agents.ref(agent.id);
      const snapshot = await ref.refresh().catch(() => null);
      const live = snapshot?.agent;
      if (!live) return;
      if (live.labels?.[QUEUE_WORKER_LABEL]) return;
      if (live.status === "running" || live.activeTurn || live.archivedAt) return;
      const model = live.model ?? null;

      const isReadOnly = live.currentModeId === "plan";

      // Refresh manual usage sources (Antigravity) at most every 5 min when the current agent is
      // Antigravity or when a non-Antigravity agent is violated and may fall back to Antigravity.
      const canRefresh = () => Date.now() - lastUsageRefreshMs > USAGE_REFRESH_MIN_MS;
      const isAgy = agent.provider.toLowerCase() === "antigravity";
      const refreshed = isAgy && canRefresh();
      if (refreshed) lastUsageRefreshMs = Date.now();
      // The user's own chat: it moves to an orchestrator profile first.
      const planMove = async (refresh: boolean) => {
        const state = await fetchDaemonState(paseo, refresh);
        return planReroute({
          profiles: state.profiles,
          disabledProviders: state.disabledProviders,
          usage: state.usage,
          settings,
          provider: agent.provider,
          model,
          requireOtherPool: true,
          requireModel: true,
          readOnly: isReadOnly,
          role: "orchestrator",
        });
      };

      let plan = await planMove(refreshed);
      if (plan.kind !== "ok" && !refreshed && canRefresh()) {
        lastUsageRefreshMs = Date.now();
        plan = await planMove(true);
      }

      if (plan.kind === "ok") {
        noTargetNotified.delete(agent.id);
        return;
      }

      const fromLabel = `${agent.provider}/${model ?? "default"}`;
      const reason = plan.violation.summary;

      if (plan.kind === "no-target") {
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

      const { target } = plan;
      const toLabel = `${target.name} (${target.provider}/${target.model})`;
      const moved = await sendWithProfile({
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

  const stopUsageRecorder = startRepeating("usage ledger", () =>
    execCommand("python", [RECORDER_SCRIPT], { timeout: 5 * 60 * 1000 }),
  );

  // Daily is enough: a month closes on the 8th of the next one. The delay keeps it off the daemon's start.
  const stopMonthCount = startRepeating("monthly count", () => countMonths(execCommand), {
    firstDelayMs: 2 * 60 * 1000,
    intervalMs: 24 * 60 * 60 * 1000,
  });

  const pickerSync = startPickerSync(async () => (await settingsCache.readReady())?.profileModelsOnly ?? null);
  const stopPickerSwitch = settingsStore.subscribe(() => pickerSync.changed());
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

  return () => {
    stopPickerSwitch();
    stopConfigWatch();
    pickerSync.stop();
    stopUsageRecorder();
    stopMonthCount();
    settingsCache.stop();
    rosterCache.stop();
    stopModelRules();
    stopOpen();
    stopCreate();
    stopCreatedModel();
    stopToolDiet();
    stopTurnAfter();
  };
}
