// The `work_page` tool: the one way a session writes the page of a work. Given to the chats of the user's, not to the
// sessions that were handed a unit. Its texts are in the context of every such chat, so they say only what changes a call.

import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import { pluginDir } from "../paseo/plugin-dir.ts";
import { endWorkPage, PAGE_MAX_BYTES, readWorkPage, writeWorkPage } from "../work/work-pages.ts";

export function createWorkPageTool() {
  return defineAgentTool({
    name: "work_page",
    description:
      "The one-page overview of a work done by several sessions; each starts with it. Write it before handing out the first unit, rewrite it as results come in.",
    input: z.object({
      work: z.string().describe('Name: a-z, 0-9, "-"; shared by all projects.'),
      action: z.enum(["read", "write", "end"]).describe("write = make or replace the whole page; end = delete it for good, once what must stay is moved."),
      text: z.string().optional().describe(`For write; at most ${PAGE_MAX_BYTES} bytes.`),
      revision: z.string().optional().describe("To replace or end: the one you were given with the page."),
    }),
    async execute({ work, action, text, revision }) {
      const dir = pluginDir();
      try {
        if ((action === "write") !== (text !== undefined)) throw new Error("`text` goes with write, and only with it");
        if (action === "read") {
          const page = await readWorkPage(dir, work);
          return { text: `Revision ${page.revision}:\n\n${page.text}` };
        }
        if (action === "write") {
          return { text: `Written, revision ${await writeWorkPage(dir, work, text ?? "", revision)}. Pass \`work: "${work}"\` to \`pick_model\` for each unit you hand out.` };
        }
        await endWorkPage(dir, work, revision);
        return { text: `The work "${work}" is over and its page is deleted.` };
      } catch (err) {
        return { text: `Not done: ${err instanceof Error ? err.message : String(err)}.`, isError: true };
      }
    },
  });
}
