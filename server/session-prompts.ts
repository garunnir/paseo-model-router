// Which of prompts/*.md a session is given, by who it answers to and what its work is.

import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Category } from "../shared/policy.ts";
import type { Audience } from "../shared/session-category.ts";

/** Development alone has text of its own. What holds for another category is what the user had remembered for it (standing memory). */
const DEV_FILES = ["dev.md"];

export function promptFiles(audience: Audience, category: Category): string[] {
  if (audience === "none") return [];
  // A queue worker's rules are the queue's own prompt; the engineering principles it always had come from here.
  if (audience === "queue") return DEV_FILES;
  const own = category === "dev" ? DEV_FILES : [];
  if (audience !== "root") return own;
  const handsOutWork = category === "orche" || category === "dev";
  return ["interactive.md", ...(handsOutWork ? ["delegation.md"] : []), ...own];
}

/** Says which text counts: Codex keeps what an earlier opening of the chat was told. */
function categoryLine(category: Category, dir: string): string {
  const line = `Session category: ${category}. It replaces any other session category, and the rules that came with it, given earlier in this conversation.`;
  // Absolute, as the session works in another repository.
  return category === "dev" ? line : `${line} Before you plan, edit or review code here, read ${path.join(dir, "dev.md")} first.`;
}

/** Read on every open, so an edit needs no plugin reload. A file that cannot be read is logged and left out: a throw would stop the session from opening. */
export async function sessionPrompts(audience: Audience, category: Category, pluginDir: string): Promise<string[]> {
  if (audience === "none") return [];
  const dir = path.join(pluginDir, "prompts");
  const texts = await Promise.all(
    promptFiles(audience, category).map(async (file) => {
      try {
        const text = (await readFile(path.join(dir, file), "utf8")).replaceAll("\r\n", "\n").trim();
        if (text) return [text];
        console.error(`[model-router] prompts/${file} is empty: the session opens without it.`);
      } catch (err) {
        console.error(`[model-router] prompts/${file} skipped:`, err);
      }
      return [];
    }),
  );
  return [...(audience === "queue" ? [] : [categoryLine(category, dir)]), ...texts.flat()];
}
