// The `pick_model` tool: reads the state, asks the routing core, words the answer.

import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import { CategorySchema, DelegateRoleSchema, type RouterSettings } from "../../shared/policy.ts";
import { delegationLabels, pageWorkspace, sessionAudience, type SessionFacts, sessionWork } from "../../shared/session-category.ts";
import { type RoutePick, toAnswer } from "../../shared/route.ts";
import { findStaff } from "../../shared/staff/find-staff.ts";
import { EMPTY_ROSTER, type Roster } from "../../shared/staff/roster.ts";
import { staffCard, staffKeys } from "../../shared/staff/staff-card.ts";
import { fetchDaemonState } from "../paseo/daemon-state.ts";
import type { SettingsCache } from "../paseo/settings-cache.ts";
import { modelFamily } from "../routing/provider-traits.ts";
import { selectModels } from "../routing/select-models.ts";
import { selectStaff } from "../staff/select-staff.ts";
import { isHeldByOldReading } from "../routing/held-back.ts";
import type { SharedUsage } from "../usage/shared-usage.ts";
import { endWhenSpent } from "../urgent/mobilize.ts";
import type { UrgentStore } from "../urgent/urgent-store.ts";
import { modeToCreate } from "../work/hold.ts";
import { inTime, notChecked, premisesAtPick } from "../work/premises.ts";
import { pageOf, projectId, usableWorkPage, workIsOpen } from "../work/work-pages.ts";

/** `provider/model` with both halves, or a bare model id when its family can be read from the name; anything else is null. */
function parseAuthor(reviewOf: string) {
  const text = reviewOf.trim();
  const slash = text.indexOf("/");
  const [provider, model] = slash < 0 ? ["", text] : [text.slice(0, slash), text.slice(slash + 1)];
  if (!model || (slash >= 0 && !provider)) return null;
  return modelFamily(provider, model) ? { provider, model } : null;
}

/** By the caller's own page, of its workspace or of the work its label names. Null = no page, no block in it, or a page that cannot be read, or not in time: nobody is stopped for that. */
async function callersPremises(caller: SessionFacts, cwd: string, readsOnly: boolean) {
  if (pageWorkspace(caller) === null) return null;
  try {
    const page = await inTime("the page was not read", async () => {
      // A project is looked for on the disk, and only the page of a named work needs one.
      const key = pageOf(caller, sessionWork(caller) === undefined ? null : await projectId(cwd));
      return key && usableWorkPage(key);
    });
    return page ? await premisesAtPick(page.text, readsOnly).catch((err) => ({ refusal: undefined, notes: [notChecked(err)] })) : null;
  } catch (err) {
    console.error("[model-router] premises not checked at a pick:", err);
    return null;
  }
}

/**
 * What `create_agent` is to be called with for a pick, but for the title and the prompt; null for a pick without a model, which
 * it refuses. A session that only reads is not told to accept by itself what it asks (`auto_accept`, OpenCode).
 */
function createAgentInput({ provider, model, modeId, thinkingOptionId, options = {} }: RoutePick, labels: Record<string, string>, readOnly: boolean) {
  if (!model) return null;
  const features = Object.fromEntries(Object.entries(options).filter(([key]) => !(readOnly && key === "auto_accept")));
  const settings = {
    ...(modeId === null ? {} : { modeId }),
    ...(thinkingOptionId === null ? {} : { thinkingOptionId }),
    ...(Object.keys(features).length > 0 ? { features } : {}),
  };
  return { provider: `${provider}/${model}`, ...(Object.keys(settings).length > 0 ? { settings } : {}), labels };
}

export function createPickModelTool(policy: SettingsCache<RouterSettings>, roster: SettingsCache<Roster>, urgent: UrgentStore, shared: SharedUsage) {
  return defineAgentTool({
    name: "pick_model",
    title: "Pick model",
    description:
      "Select the best available Paseo agent profile (provider, model, modeId, thinkingOptionId) according to Model Router priority, blocked-provider rules, and live quota windows (including Antigravity 3p vs gemini split). Always call this before spawning subagents, advisors, arena candidates, handovers, or schedules.",
    input: z.object({
      category: CategorySchema.default("dev").describe(
        "What the work is. dev = code, tools, technical documents, and writing up a plan or design document once it is decided; art = images, 3D models, visual judgement; writing = text that is itself the result (dialogue, story, descriptions), not technical or design documents; orche = the chat the user talks in, and deciding what to make (game or feature planning): primary = a new user-chat tab (always orche, since the user only talks directly to orche; a separate tab that runs decided dev, art or writing work picks that work's category and keeps the returned label `mr` = `<category>:delegated` unchanged, just like a subagent), light = the report of a finished run, advisor = ideas for a plan or the holes in it. Only profiles the user switched on in that category answer (orche goes on with dev ones; a named `staff` may come from another).",
      ),
      role: DelegateRoleSchema.default("primary").describe(
        "primary = main coding/planning; light = faster/lighter tasks; advisor = second opinion preferring a different model family; reader = read-only investigation (implies readOnly); diverse = distinct models for arena/committee.",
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
      reviewOf: z
        .string()
        .optional()
        .describe(
          "Only with role 'advisor', when the pick is to review work: the model that made the work, as provider/model, copied from the earlier pick (or your own model if you made it). The first pick is of another model family than that one when the category has one available for this call, even a profile without the advisor role (outsideRole: true), so exclude nothing by hand; a warning names every pick that is of the author's family (a named `staff` stays as named).",
        ),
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
          "Set true for read-only auditors/reviewers, only for a session that never implements (its labels keep it a reviewer to the end): picks the provider's read-only mode where it has one, else warns to enforce it in the prompt.",
        ),
    }),
    async execute(input, context) {
      // Fail closed: the defaults know neither the OFF switches nor which profile is for the user's chat only.
      const unreadable = { text: "Model Router could not read its policy, so it picks nobody. Tell the user.", isError: true };
      const before = await policy.read();
      if (!before) return unreadable;
      const author = input.reviewOf === undefined ? undefined : parseAuthor(input.reviewOf);
      if (author === null || (author && input.role !== "advisor")) {
        return {
          text: "Nobody was picked: `reviewOf` goes only with role 'advisor' and names the model that made the work, as provider/model. Correct the call, or leave `reviewOf` out if this is not a review.",
          isError: true,
        };
      }
      const seen = await urgent.read();
      const [state, callerRefetch] = await Promise.all([
        fetchDaemonState(context.paseo, Boolean(input.refreshUsage)),
        context.paseo.agents
          .ref(context.agent.id)
          .refresh()
          .catch(() => null),
      ]);
      state.usage = shared.newest(state.usage);
      if (!input.refreshUsage && isHeldByOldReading(state, before)) state.usage = await shared.forHeldBack(context.paseo, state.usage);
      const caller = callerRefetch && { ...callerRefetch.agent, background: context.agent.background };
      // An orchestrator builds nothing itself, but whoever hands over is to know of a passed kill line.
      const readsOnly = input.category === "orche" || Boolean(input.readOnly) || input.role === "reader";
      const premises = caller && (input.category === "dev" || input.category === "orche") ? await callersPremises(caller, context.agent.cwd, readsOnly) : null;
      if (premises?.refusal) return { text: premises.refusal, isError: true };
      // The policy is read again last, after every wait: the answer is of the policy as saved when it is given.
      const staff = (await roster.read()) ?? EMPTY_ROSTER;
      const settings = await policy.read();
      if (!settings) return unreadable;
      // Not waited for: nobody of a spent pool is put first anyway.
      void endWhenSpent(urgent, seen, state, settings);
      const callerModel = callerRefetch?.agent.model ?? null;
      const cards = staffKeys(staff, state.profiles.map((p) => p.model)).map((key) => staffCard(staff, key));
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
        category: input.category,
        role: input.role,
        count: input.count,
        callerProvider: context.agent.provider,
        callerModel,
        author,
        urgentPool: urgent.pool(),
        excludeProviders: input.excludeProviders,
        excludeModels: input.excludeModels,
        readOnly: Boolean(input.readOnly),
        // Whom a queue session hands work to may have nobody to answer what it asks.
        unattended: sessionAudience({ labels: callerRefetch?.agent.labels }) === "queue",
      };
      const decision = member ? selectStaff(request, member.key) : selectModels(request);
      if (premises) decision.warnings.push(...premises.notes);
      // A new orche in the caller's workspace starts held where the provider permits it.
      const workspaceId = context.agent.workspaceId;
      if (decision.category === "orche" && workspaceId && workIsOpen(workspaceId)) {
        decision.picks = decision.picks.map((p) => ({ ...p, modeId: modeToCreate(p.provider, p.modeId) }));
      }

      const labels = delegationLabels(decision.category, decision.role, decision.readOnly);
      const inputs = decision.picks.map((pick) => createAgentInput(pick, labels, decision.readOnly));
      decision.picks.forEach(({ name }, i) => {
        if (!inputs[i]) decision.warnings.push(`Profile ${name} names no model, so create_agent cannot be called for it: the user has to set one in Paseo.`);
      });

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
            : `Nobody was picked for ${decision.category}/${decision.role}. Tell the user instead of asking in another category.`;

      const warningBlock =
        decision.warnings.length > 0 ? `\nWarnings: ${decision.warnings.join(" | ")}` : "";

      const inputLines = inputs.map((input, i) => (input ? `\ncreate_agent input for pick ${i + 1} (add title and initialPrompt): ${JSON.stringify(input)}` : "")).join("");
      const answer = toAnswer(decision);

      return {
        text: `${summary}${warningBlock}${inputLines}`,
        // What is for `create_agent` is added here alone, so the CLI's answer does not have it.
        structuredContent: {
          ...answer,
          picks: answer.picks.map((pick, i) => ({ ...pick, ...(inputs[i] ? { create_agent: inputs[i] } : {}) })),
          ...(answer.picks.length > 0 ? { labels } : {}),
        },
        isError: decision.picks.length === 0,
      };
    },
  });
}
