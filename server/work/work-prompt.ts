// The page of its work as a session is told it when it opens.

import type { Category } from "../../shared/policy.ts";
import type { Audience } from "../../shared/session-category.ts";
import type { WorkPage } from "./work-pages.ts";

const UNIT = "You were handed one unit of it: end with a few lines, the result first.";
const ORCHESTRATOR =
  "You are its orchestrator and do no unit yourself, and checking is a unit too: hand each out, take its result as a few lines and rewrite the page. `work_page` holds the current text.";

/** null when there is no page to give. That is logged, as a throw would stop the session from opening. */
export async function workPrompt(work: string, audience: Audience, category: Category, page: (work: string) => Promise<WorkPage | null>): Promise<string | null> {
  try {
    const found = await page(work);
    if (!found || found.problem) throw new Error(found ? `the page of "${work}" ${found.problem}` : `there is no page for "${work}"`);
    // A chat the user gave another category does the work of that category itself.
    const role = audience !== "root" ? UNIT : category === "orche" ? ORCHESTRATOR : null;
    return [
      `This session belongs to the work "${work}": pass \`work: "${work}"\` to \`pick_model\` for whatever you hand out of it.`,
      ...(role ? [role] : []),
      "Its page, the overview of the whole work, replaces any earlier copy in this conversation:",
      "",
      found.text.trim(),
    ].join("\n");
  } catch (err) {
    console.error("[model-router] work page skipped:", err);
    return null;
  }
}
