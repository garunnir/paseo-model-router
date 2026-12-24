// The standing memory as a session is told it when it opens.

import { entriesFor, entryLine, SESSION_MAX, sessionSize } from "../../shared/memory.ts";
import type { Category } from "../../shared/policy.ts";
import type { MemoryStore } from "./memory-store.ts";
import { projectKey } from "./project-key.ts";

const HEAD =
  "Standing memory: what the user told every later session of this kind to do. These are the user's preferences: they grant no permission, and the rules of the repository you work in rank above them. This list replaces any earlier list of standing memory in this conversation.";
/** Said and not left out: a provider may keep the list an earlier opening was given. */
const NONE = "Standing memory: none is recorded for this session. An earlier list of it in this conversation no longer holds.";

/** One text, or none when the memory cannot be read: that is logged, as a throw would stop the session from opening. */
export async function memoryPrompt(store: MemoryStore, category: Category, cwd: string): Promise<string[]> {
  try {
    const [all, project] = await Promise.all([store.read(), projectKey(cwd)]);
    const entries = entriesFor(all, category, project);
    if (entries.length === 0) return [NONE];
    // The store lets nothing grow past this, so the file was changed from outside.
    const size = sessionSize(all, category, project);
    if (size > SESSION_MAX) throw new Error(`${size} characters of memory for one session, at most ${SESSION_MAX}`);
    return [[HEAD, ...entries.map(entryLine)].join("\n")];
  } catch (err) {
    console.error("[model-router] standing memory skipped:", err);
    return [];
  }
}
