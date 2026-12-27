// The `pick_model` tool: reads the state, asks the routing core, words the answer.

import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import { CategorySchema, DelegateRoleSchema, type RouterSettings } from "../../shared/policy.ts";
import { delegationLabels, NO_WORK, orchestratedWork } from "../../shared/session-category.ts";
import { toAnswer } from "../../shared/route.ts";
import { findStaff } from "../../shared/staff/find-staff.ts";
import { EMPTY_ROSTER, type Roster } from "../../shared/staff/roster.ts";
import { staffCard, staffKeys } from "../../shared/staff/staff-card.ts";
import { fetchDaemonState } from "../paseo/daemon-state.ts";
import { pluginDir } from "../paseo/plugin-dir.ts";
import type { SettingsCache } from "../paseo/settings-cache.ts";
import { modelFamily } from "../routing/provider-traits.ts";
import { selectModels } from "../routing/select-models.ts";
import { selectStaff } from "../staff/select-staff.ts";
import { modeToCreate } from "../work/hold.ts";
import { usableWorkPage } from "../work/work-pages.ts";

/** `provider/model` with both halves, or a bare model id when its family can be read from the name; anything else is null. */
function parseAuthor(reviewOf: string) {
  const text = reviewOf.trim();
  const slash = text.indexOf("/");
  const [provider, model] = slash < 0 ? ["", text] : [text.slice(0, slash), text.slice(slash + 1)];
  if (!model || (slash >= 0 && !provider)) return null;
  return modelFamily(provider, model) ? { provider, model } : null;
}

/** Why nobody is picked for this work: each session of a work starts with its page, so the page comes first. */
async function workRefusal(work: string): Promise<string | null> {
  if (work === NO_WORK) return null;
  if (work === "") return `Nobody was picked: \`work\` is missing. Call again with the name of the work this is part of, or "${NO_WORK}" for a one-off.`;
  try {
    await usableWorkPage(pluginDir(), work);
    return null;
  } catch (err) {
    return `Nobody was picked: ${err instanceof Error ? err.message : String(err)}. The page is written with the tool \`work_page\`; if you do not have it, tell the agent that handed you your work.`;
  }
}

export function createPickModelTool(policy: SettingsCache<RouterSettings>, roster: SettingsCache<Roster>) {
  return defineAgentTool({
    name: "pick_model",
    title: "Pick model",
    description:
      "Select the best available Paseo agent profile (provider, model, modeId, thinkingOptionId) according to Model Router priority, blocked-provider rules, and live quota windows (including Antigravity 3p vs gemini split). Always call this before spawning subagents, advisors, arena candidates, handovers, or schedules.",
    input: z.object({
      // Required, as said at the end of this schema. Claude and OpenCode sessions keep the schema they opened with, so one
      // from before this field calls without it and gets here, to be told what to pass; a failed parse would answer with
      // zod's own report. For the other providers Paseo checks each call against the present schema and answers itself.
      work: z.string().optional().describe(`The larger work this is part of, by the name of its \`work_page\`; "${NO_WORK}" for a one-off.`),
      category: CategorySchema.default("dev").describe(
        "What the work is. dev = code, tools, technical documents, and writing up a plan or design document once it is decided; art = images, 3D models, visual judgement; writing = text that is itself the result (dialogue, story, descriptions), not technical or design documents; orche = the chat the user talks in, and deciding what to make (game or feature planning): primary = a new user-chat tab (always orche, since the user only talks directly to orche; a separate tab that runs decided dev, art or writing work picks that work's category and keeps its returned labels unchanged with origin `delegated`, just like a subagent), light = the report of a finished run, advisor = ideas for a plan or the holes in it. Only profiles the user switched on in that category answer (orche goes on with dev ones; a named `staff` may come from another).",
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
    }).meta({ required: ["work"] }),
    async execute(input, context) {
      // Fail closed: the defaults know neither the OFF switches nor which profile is for the user's chat only.
      const unreadable = { text: "Model Router could not read its policy, so it picks nobody. Tell the user.", isError: true };
      if (!(await policy.read())) return unreadable;
      const author = input.reviewOf === undefined ? undefined : parseAuthor(input.reviewOf);
      if (author === null || (author && input.role !== "advisor")) {
        return {
          text: "Nobody was picked: `reviewOf` goes only with role 'advisor' and names the model that made the work, as provider/model. Correct the call, or leave `reviewOf` out if this is not a review.",
          isError: true,
        };
      }
      const [state, callerRefetch] = await Promise.all([
        fetchDaemonState(context.paseo, Boolean(input.refreshUsage)),
        context.paseo.agents
          .ref(context.agent.id)
          .refresh()
          .catch(() => null),
      ]);
      // The policy is read again last, after every wait: the answer is of the policy as saved when it is given.
      const staff = (await roster.read()) ?? EMPTY_ROSTER;
      const work = input.work ?? "";
      const noPage = await workRefusal(work);
      if (noPage) return { text: noPage, isError: true };
      const settings = await policy.read();
      if (!settings) return unreadable;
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
        excludeProviders: input.excludeProviders,
        excludeModels: input.excludeModels,
        readOnly: Boolean(input.readOnly),
      };
      const decision = member ? selectStaff(request, member.key) : selectModels(request);
      const labels = decision.picks.length > 0 ? delegationLabels(decision.category, decision.role, decision.readOnly, work) : undefined;
      // The orchestrator of a work starts in the mode it is held in, or its first turn would be free.
      if (orchestratedWork({ labels })) decision.picks = decision.picks.map((p) => ({ ...p, modeId: modeToCreate(p.provider, p.modeId) }));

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

      const labelsLine = labels ? `\nlabels for create_agent: ${JSON.stringify(labels)}` : "";

      return {
        text: `${summary}${warningBlock}${labelsLine}`,
        // The labels are for `create_agent` alone, so the CLI's answer does not have them.
        structuredContent: { ...toAnswer(decision), ...(labels ? { labels } : {}) },
        isError: decision.picks.length === 0,
      };
    },
  });
}
