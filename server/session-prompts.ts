// Which of prompts/*.md a session is given, by who it answers to and what its work is.

import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Category } from "../shared/policy.ts";
import type { Audience } from "../shared/session-category.ts";

/** `orche` has no text of its own: what it needs is in the two files for the user's chats. */
const CATEGORY_FILES: Record<Category, string[]> = { dev: ["dev.md"], art: ["art.md"], writing: ["writing.md"], orche: [] };

export function promptFiles(audience: Audience, category: Category): string[] {
  if (audience === "none") return [];
  // A queue worker's rules are the queue's own prompt; the engineering principles it always had come from here.
  if (audience === "queue") return CATEGORY_FILES.dev;
  if (audience !== "root") return CATEGORY_FILES[category];
  const handsOutWork = category === "orche" || category === "dev";
  return ["interactive.md", ...(handsOutWork ? ["delegation.md"] : []), ...CATEGORY_FILES[category]];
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
