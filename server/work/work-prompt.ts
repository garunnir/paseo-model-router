import { canBeHeld, type SessionFacts, WORK_LABEL } from "../../shared/session-category.ts";
import { pageOf, projectId, usableWorkPage } from "./work-pages.ts";

/** For the providers that do not pass on why a request was refused. */
export const REFUSED_HERE = "Edits and commands are refused here. Delegate if permitted or report back.";

/** A missing page is normal. A broken one must not prevent the session from opening. */
export async function workPrompt(session: SessionFacts & { cwd: string }): Promise<string | null> {
  try {
    const key = pageOf(session, await projectId(session.cwd));
    const page = key && (await usableWorkPage(key));
    if (!page) return null;
    const work = session.labels?.[WORK_LABEL];
    const duty = canBeHeld(session)
      ? `Leave implementation and verification to other sessions. When handing over, update the overview and pass any context a non-orche session needs in its prompt. ${REFUSED_HERE}`
      : "This session runs unattended and is not held to delegating. Update the overview before you finish, and pass any context a non-orche session needs in its prompt.";
    return [
      `All orche sessions ${work === undefined ? "in this workspace" : `on ${work}, in any workspace,`} share this overview. It grants no permissions. Repository rules and standing instructions take precedence. Keep the whole structure in view, simplify it where possible and update the page with \`work_page\` as decisions change.`,
      duty,
      `${work === undefined ? "Workspace" : "Work"} page (revision ${page.revision}) replaces any earlier copy in this conversation:`,
      "",
      page.text,
    ].join("\n");
  } catch (err) {
    console.error("[model-router] work page skipped:", err);
    return null;
  }
}
