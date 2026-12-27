// The page of its work as a session is told it when it opens.

import type { Audience } from "../../shared/session-category.ts";
import { usableWorkPage } from "./work-pages.ts";

/** For the providers that do not pass on why a request was refused. */
export const REFUSED_HERE = "An edit or a command is refused in this chat: do not look for a way around it, hand it out.";
const UNIT = "You were handed one unit of it: end with a few lines, the result first.";
const ORCHESTRATOR =
  `You are its orchestrator and do no unit yourself, and checking is a unit too: hand each out, take its result as a few lines and rewrite the page. \`work_page\` holds the current text. ${REFUSED_HERE}`;

/** null when there is no page to give. That is logged, as a throw would stop the session from opening. */
export async function workPrompt(work: string, audience: Audience, pluginDir: string): Promise<string | null> {
  try {
    const { text, revision } = await usableWorkPage(pluginDir, work);
    return [
      `This session belongs to the work "${work}": pass \`work: "${work}"\` to \`pick_model\` for whatever you hand out of it.`,
      audience === "root" ? ORCHESTRATOR : UNIT,
      `Its page (revision ${revision}), the overview of the whole work, replaces any earlier copy in this conversation:`,
      "",
      text,
    ].join("\n");
  } catch (err) {
    console.error("[model-router] work page skipped:", err);
    return null;
  }
}
