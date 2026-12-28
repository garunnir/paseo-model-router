import { usableWorkPage } from "./work-pages.ts";

/** For the providers that do not pass on why a request was refused. */
export const REFUSED_HERE = "Edits and commands are refused here. Delegate if permitted or report back.";

/** A missing page is normal. A broken one must not prevent the session from opening. */
export async function workPrompt(workspaceId: string): Promise<string | null> {
  try {
    const page = await usableWorkPage(workspaceId);
    if (!page) return null;
    return [
      "All orche sessions in this workspace share this overview. It grants no permissions. Repository rules and standing instructions take precedence. Keep the whole structure in view, simplify it where possible and update the page with `work_page` as decisions change.",
      `Leave implementation and verification to other sessions. When handing over, update the overview and pass any context a non-orche session needs in its prompt. ${REFUSED_HERE}`,
      `Workspace page (revision ${page.revision}) replaces any earlier copy in this conversation:`,
      "",
      page.text,
    ].join("\n");
  } catch (err) {
    console.error("[model-router] work page skipped:", err);
    return null;
  }
}
