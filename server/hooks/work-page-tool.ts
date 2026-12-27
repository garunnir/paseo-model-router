// The `work_page` tool: the one way a session writes the page of a work. Given to the chats of the user's, not to the
// sessions that were handed a unit.

import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import { PAGE_MAX_BYTES, type WorkPages } from "../work/work-pages.ts";

export function createWorkPageTool(pages: WorkPages) {
  return defineAgentTool({
    name: "work_page",
    title: "Work page",
    description: `Holds the one page of a work that is handed out to several sessions: its overview (what it is for in the user's words, the design, the units and their state, where the facts are). Write it before you hand anything out: \`pick_model\` takes the name of the work, and every session opened with the labels it returns starts with the page. Rewrite it as results come in; a session gets the new text when it next opens.`,
    input: z.object({
      work: z.string().describe("The name of the work: a-z, 0-9 and \"-\", at most 64 characters. The names of all projects are in one list, so make it specific."),
      action: z
        .enum(["read", "write", "end"])
        .describe("read = the current text; write = make the page, or replace all of it with `text`; end = the work is over: deletes the page for good, so first move what must stay."),
      text: z.string().optional().describe(`Only with write: the whole page, in Markdown, at most ${PAGE_MAX_BYTES} bytes of UTF-8 (a Korean letter is 3).`),
    }),
    async execute({ work, action, text }, { agent }) {
      const failed = (reason: string) => ({ text: `Not done: ${reason}`, isError: true });
      if ((action === "write") !== (text !== undefined)) return failed("`text` goes with write, and only with it.");
      try {
        if (action === "read") {
          const page = await pages.read(work);
          if (!page) return failed(`there is no page for "${work}".`);
          pages.shown(agent.id, work, page.text);
          return { text: page.problem ? `This page ${page.problem}, so no session can start with it: write it again.\n\n${page.text}` : page.text };
        }
        const refused = action === "write" ? await pages.write(agent.id, work, text ?? "") : await pages.end(agent.id, work);
        if (refused) return failed(refused);
        return { text: action === "write" ? `Written. Pass \`work: "${work}"\` to \`pick_model\` for each unit you hand out.` : `The work "${work}" is over and its page is deleted.` };
      } catch (err) {
        return failed(`${err instanceof Error ? err.message : String(err)}.`);
      }
    },
  });
}
