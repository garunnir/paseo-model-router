import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import { endWorkPage, PAGE_MAX_BYTES, readWorkPage, writeWorkPage } from "../work/work-pages.ts";
import { REFUSED_HERE } from "../work/work-prompt.ts";
import { endWork, pageCaller } from "./hold-orchestrator.ts";

export function createWorkPageTool() {
  return defineAgentTool({
    name: "work_page",
    description:
      "Optional overview for all orche sessions here. Keep workspace-only instructions, goals, decisions and progress together. Decide when it helps, especially for handover. Read, write or end it on any turn. While it exists, delegate implementation and verification.",
    input: z.object({
      action: z.enum(["read", "write", "end"]).describe("write = make or replace the whole page; end = delete it for good, once what must stay is moved."),
      text: z.string().optional().describe(`For write; at most ${PAGE_MAX_BYTES} UTF-8 bytes.`),
      revision: z.string().optional().describe("To replace or end: the one you were given with the page."),
    }),
    async execute({ action, text, revision }, { agent, paseo }) {
      try {
        if ((action === "write") !== (text !== undefined)) throw new Error("`text` goes with write, and only with it");
        if (action === "end") {
          await endWork(agent, paseo, (workspaceId) => endWorkPage(workspaceId, revision));
          return { text: "Workspace page deleted. Only this chat may return to its profile mode at turn end. Read-only sessions keep their restrictions." };
        }
        const { workspaceId } = await pageCaller(agent, paseo);
        if (action === "read") {
          const page = await readWorkPage(workspaceId);
          return { text: `Revision ${page.revision}:\n\n${page.text}` };
        }
        const written = await writeWorkPage(workspaceId, text ?? "", revision);
        return { text: `Written, revision ${written}. All orche sessions here share this page. From your next turn on: ${REFUSED_HERE}` };
      } catch (err) {
        return { text: `Not done: ${err instanceof Error ? err.message : String(err)}.`, isError: true };
      }
    },
  });
}
