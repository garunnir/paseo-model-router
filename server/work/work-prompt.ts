// What a session is told of its work when it opens: its orchestrator the page, whoever was handed a unit only its part.

import type { Audience } from "../../shared/session-category.ts";
import { usableWorkPage } from "./work-pages.ts";

/** For the providers that do not pass on why a request was refused. */
export const REFUSED_HERE = "An edit or a command is refused in this chat: do not look for a way around it, hand it out.";
const ORCHESTRATOR =
  `You are its orchestrator: you hand the work out and record it, and all the while keep the whole in view: how its large structure can become simpler, and which way of working is efficient. The page is yours alone to read and write (\`work_page\`); a unit does not see it, so its prompt carries what it needs. You do no unit yourself, checking included. ${REFUSED_HERE}`;

/** `canPick` = the session is given `pick_model`. Answers null when the work has no usable page, a unit's session included. That is logged, as a throw would stop the session from opening. */
export async function workPrompt(work: string, audience: Audience, canPick: boolean, pluginDir: string): Promise<string | null> {
  try {
    const { text, revision } = await usableWorkPage(pluginDir, work);
    if (audience !== "root") {
      const part = `You were handed one unit of the work "${work}": end with a few lines, the result first.`;
      return canPick ? `${part} If you hand out part of it, pass \`work: "${work}"\` to \`pick_model\`.` : part;
    }
    return [
      `This session belongs to the work "${work}": pass \`work: "${work}"\` to \`pick_model\` for whatever you hand out of it.`,
      ORCHESTRATOR,
      `Its page (revision ${revision}), the overview of the whole work, replaces any earlier copy in this conversation:`,
      "",
      text,
    ].join("\n");
  } catch (err) {
    console.error("[model-router] work page skipped:", err);
    return null;
  }
}
