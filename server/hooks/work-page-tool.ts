import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import { canBeHeld } from "../../shared/session-category.ts";
import { modelFamily } from "../routing/provider-traits.ts";
import { checkPremises, lineProblem, readValues, reviewerProblem } from "../work/premises.ts";
import { endWorkPage, namedPage, PAGE_MAX_BYTES, readWorkPage, writeWorkPage } from "../work/work-pages.ts";
import { REFUSED_HERE } from "../work/work-prompt.ts";
import { latestTypedMessage } from "../memory/latest-typed.ts";
import { type Chat, endWork, pageCaller } from "./hold-orchestrator.ts";

export function createWorkPageTool() {
  return defineAgentTool({
    name: "work_page",
    description:
      "Optional overview all orche sessions here share: instructions, goals, decisions, progress. Helps at a handover. While it exists, delegate implementation and verification.",
    input: z.object({
      action: z.enum(["read", "write", "end"]).describe("write = make or replace the whole page; end = delete it for good, once what must stay is moved."),
      text: z.string().optional().describe(`For write; at most ${PAGE_MAX_BYTES} UTF-8 bytes.`),
      revision: z.string().optional().describe("To replace or end: the one given with the page."),
      work: z.string().optional().describe("Another work's page in this project, as work/stairs-plan."),
    }),
    async execute({ action, text, revision, work }, { agent, paseo }) {
      const pageFor = (chat: Chat) => (work === undefined ? chat.page : namedPage(chat.project, work));
      try {
        if ((action === "write") !== (text !== undefined)) throw new Error("`text` goes with write, and only with it");
        if (action === "end") {
          const letsGo = await endWork(agent, paseo, async (chat) => {
            const page = pageFor(chat);
            await endWorkPage(page, revision);
            return page;
          });
          if (!letsGo) return { text: "Page deleted." };
          return { text: "Workspace page deleted. Only this chat may return to its profile mode at turn end. Read-only sessions keep their restrictions." };
        }
        const chat = await pageCaller(agent, paseo);
        const page = pageFor(chat);
        if (action === "read") {
          const given = await readWorkPage(page);
          return { text: `Revision ${given.revision}:\n\n${given.text}` };
        }
        let premises = "";
        const written = await writeWorkPage(page, text ?? "", revision, async (before) => {
          premises = await checkPremises(before, text ?? "", {
            values: readValues,
            lineProblem: (file, line) => lineProblem(agent.cwd, file, line),
            // A turn that cannot be told is not the user's.
            typedByUser: async () => (await latestTypedMessage(paseo, agent.id).catch(() => null)) !== null,
            async reviewer(id, measuredAt) {
              if (id === agent.id) return { problem: "that is yourself" };
              const its = (await paseo.agents.ref(id).refresh().catch(() => null))?.agent;
              const problem = reviewerProblem(its, measuredAt);
              if (problem || !its) return { problem: problem ?? undefined };
              const family = modelFamily(its.provider, its.model ?? null);
              return family && family === modelFamily(chat.live.provider, chat.live.model ?? null) ? { remark: `The reviewer ${id} is of your own model family, ${family}` } : {};
            },
          });
        });
        if (page !== chat.page || !canBeHeld(chat.live)) return { text: `Written, revision ${written}. It does not hold this chat.${premises}` };
        return { text: `Written, revision ${written}. All orche sessions here share this page. From your next turn on: ${REFUSED_HERE}${premises}` };
      } catch (err) {
        return { text: `Not done: ${err instanceof Error ? err.message : String(err)}.`, isError: true };
      }
    },
  });
}
