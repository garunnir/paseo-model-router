// Makes the pieces that come from prompts/*.md, and the line that names the category. Who is given which: `session-parts.ts`.

import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Category } from "../shared/policy.ts";
import type { SessionPart } from "./session-parts.ts";

/** What the user reads for each file. */
const TITLE: Record<string, string> = { "interactive.md": "내 채팅 규칙", "delegation.md": "나눠주기", "reader.md": "조사 지침", "dev.md": "개발 원칙" };

const promptsDir = (pluginDir: string) => path.join(pluginDir, "prompts");

/** Says which text counts: Codex keeps what an earlier opening of the chat was told. */
export function categoryPart(category: Category, pluginDir: string): SessionPart {
  const line = `Session category: ${category}. It replaces any other session category, and the rules that came with it, given earlier in this conversation.`;
  // Absolute, as the session works in another repository.
  const text = category === "dev" ? line : `${line} Before you plan, edit or review code here, read ${path.join(promptsDir(pluginDir), "dev.md")} first.`;
  return { id: "category", title: "역할 줄", source: "server/session-prompts.ts", text };
}

/** `{prompts}` in a text = the folder of these files, absolute, as the session works in another repository. Read on every open, so an edit needs no plugin reload. A file that cannot be read is logged and left out: a throw would stop the session from opening. */
export async function promptParts(files: readonly string[], pluginDir: string): Promise<SessionPart[]> {
  const parts = await Promise.all(
    files.map(async (file) => {
      try {
        const dir = promptsDir(pluginDir);
        const text = (await readFile(path.join(dir, file), "utf8")).replaceAll("\r\n", "\n").replaceAll("{prompts}", dir.replaceAll("\\", "/")).trim();
        if (text) return [{ id: `prompts/${file}`, title: TITLE[file] ?? file, source: `prompts/${file}`, text }];
        console.error(`[model-router] prompts/${file} is empty: the session opens without it.`);
      } catch (err) {
        console.error(`[model-router] prompts/${file} skipped:`, err);
      }
      return [];
    }),
  );
  return parts.flat();
}
