// The `work_page` tool: the one way a session writes the page of a work. Given to the chats of the user's, not to the
// sessions that were handed a unit. Its texts are in the context of every such chat, so they say only what changes a call.

import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import { WORK_KEY } from "../../shared/session-category.ts";
import { pluginDir } from "../paseo/plugin-dir.ts";
import { endWorkPage, PAGE_MAX_BYTES, readWorkPage, writeWorkPage } from "../work/work-pages.ts";
import { REFUSED_HERE } from "../work/work-prompt.ts";
import { endWork, forgetEnd } from "./hold-orchestrator.ts";

export function createWorkPageTool() {
  return defineAgentTool({
    name: "work_page",
    description:
      "The one-page overview of a work you hand out to several sessions; only you see it. Write it before the first unit, rewrite it as your view of the whole changes.",
    input: z.object({
      work: z.string().describe('Name: a-z, 0-9, "-"; shared by all projects.'),
      action: z.enum(["read", "write", "end"]).describe("write = make or replace the whole page; end = delete it for good, once what must stay is moved."),
      text: z.string().optional().describe(`For write; at most ${PAGE_MAX_BYTES} bytes.`),
      revision: z.string().optional().describe("To replace or end: the one you were given with the page."),
    }),
    async execute({ work, action, text, revision }, { agent, paseo }) {
      const dir = pluginDir();
      try {
        if ((action === "write") !== (text !== undefined)) throw new Error("`text` goes with write, and only with it");
        if (action === "read") {
          const page = await readWorkPage(dir, work);
          return { text: `Revision ${page.revision}:\n\n${page.text}` };
        }
        if (action === "write") {
          const written = `Written, revision ${await writeWorkPage(dir, work, text ?? "", revision)}.`;
          forgetEnd(agent.id);
          try {
            // Whoever writes the page is the orchestrator: from here on the chat opens with the page, and is held.
            await paseo.agents.ref(agent.id).setMetadata({ [WORK_KEY]: work });
          } catch (err) {
            return { text: `${written} But this chat could not be noted as the orchestrator of the work: ${err instanceof Error ? err.message : String(err)}. Write the page once more, with that revision.`, isError: true };
          }
          return { text: `${written} Pass \`work: "${work}"\` to \`pick_model\` for each unit you hand out; it does not see the page, so its prompt carries what it needs. From your next turn on: ${REFUSED_HERE}` };
        }
        await endWork(agent, work, paseo, () => endWorkPage(dir, work, revision));
        return { text: `The work "${work}" is over and its page is deleted. If this chat was held for it, the plugin tries to give it the mode of its profile when this turn ends; should it still ask after that, the user raises the mode in the composer.` };
      } catch (err) {
        return { text: `Not done: ${err instanceof Error ? err.message : String(err)}.`, isError: true };
      }
    },
  });
}
