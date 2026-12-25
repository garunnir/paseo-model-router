// Standing memory: what the user told every later session to do, for one category of work or all, one project or all.

import { z } from "zod";
import { CATEGORIES, type Category, CategorySchema } from "./policy.ts";

export const MEMORY_VERSION = 1;
export const TEXT_MAX = 300;
/** What the entries of one session may add up to, as given to it. */
export const SESSION_MAX = 3000;

export const MemoryCategorySchema = z.enum([...CategorySchema.options, "common"]);
export type MemoryCategory = z.infer<typeof MemoryCategorySchema>;
export const MEMORY_CATEGORIES = MemoryCategorySchema.options;

const SourceSchema = z.strictObject({
  /** said = recorded during a human-typed turn; inferred = the agent's word alone or an automated turn; manual = typed or edited on the screen. */
  kind: z.enum(["said", "inferred", "manual"]),
  /** Provenance text captured from the user's message (kept under `quote` for memory.json v1 compatibility). */
  quote: z.string().optional(),
  agentId: z.string().optional(),
  /** The typed user message ID for this turn (older entries without it were unverified candidates). */
  messageId: z.string().optional(),
  /** When it was recorded, or edited. */
  at: z.string(),
});

const TextSchema = z.string().min(1).max(TEXT_MAX);
/** The git folder shared by the checkouts of a repository (`server/memory/project-key.ts`); null = every project. */
const ProjectSchema = z.string().min(1).nullable();

const StateSchema = z.strictObject({
  text: TextSchema,
  category: MemoryCategorySchema,
  project: ProjectSchema,
  /** pending = a candidate: it reaches no session until the user approves it. */
  status: z.enum(["active", "pending"]),
  source: SourceSchema,
  /** On a candidate: the entry it takes the place of once approved. */
  replaces: z.string().optional(),
});
export type MemoryState = z.infer<typeof StateSchema>;

export const MemoryEntrySchema = StateSchema.extend({
  id: z.string().min(1),
  /** Counts the changes. A press names the one it saw, so an old row in a chat cannot undo a newer change. */
  rev: z.number().int().positive(),
  /** One step back: what an undo restores. */
  previous: StateSchema.optional(),
});
export type MemoryEntry = z.infer<typeof MemoryEntrySchema>;

export const MemoryFileSchema = z.strictObject({ version: z.literal(MEMORY_VERSION), entries: z.array(MemoryEntrySchema) });

/** An entry just made is taken back by removing it; one that was undone has no further step. */
export const canUndo = (entry: MemoryEntry): boolean => entry.previous !== undefined || entry.rev === 1;

export const sameScope = (a: Pick<MemoryState, "category" | "project">, b: Pick<MemoryState, "category" | "project">): boolean =>
  a.category === b.category && a.project === b.project;

/**
 * The entry a candidate takes the place of once it holds: the one it names, while both are for the same work. The user may
 * have given either another category or project since; then the candidate stands beside that entry.
 */
export const replacedBy = (entries: readonly MemoryEntry[], candidate: Pick<MemoryState, "replaces" | "category" | "project">) =>
  entries.find((entry) => entry.id === candidate.replaces && sameScope(entry, candidate));

const seen = { id: z.string(), rev: z.number().int() };
const content = { text: TextSchema, category: MemoryCategorySchema, project: ProjectSchema };
/** What the user can do on the screen and in the chat. */
export const UserChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("approve"), ...seen }),
  z.object({ kind: z.literal("edit"), ...seen, ...content }),
  z.object({ kind: z.literal("delete"), ...seen }),
  z.object({ kind: z.literal("undo"), ...seen }),
  z.object({ kind: z.literal("add"), ...content }),
]);
export type UserChange = z.infer<typeof UserChangeSchema>;

/** As a session is told. The ID is for `replaces` of `remember_instruction`. */
export const entryLine = (entry: MemoryEntry): string =>
  `- [${entry.id} | ${entry.category}, ${entry.project === null ? "every project" : "this project"}] ${entry.text}`;

export function entriesFor(entries: readonly MemoryEntry[], category: Category, project: string | null): MemoryEntry[] {
  return entries.filter(
    (entry) =>
      entry.status === "active" &&
      (entry.category === "common" || entry.category === category) &&
      (entry.project === null || entry.project === project),
  );
}

export const sessionSize = (entries: readonly MemoryEntry[], category: Category, project: string | null): number =>
  entriesFor(entries, category, project).map(entryLine).join("\n").length;

/** The kind of session a change would give more than it may get, null when there is none. One that was too full before and does not grow may stay. */
export function overfilled(before: readonly MemoryEntry[], after: readonly MemoryEntry[]) {
  const projects = new Set([null, ...after.map((entry) => entry.project)]);
  const full = [...projects].flatMap((project) =>
    CATEGORIES.map((category) => ({ category, project, size: sessionSize(after, category, project) })).filter(
      ({ category, size }) => size > SESSION_MAX && size > sessionSize(before, category, project),
    ),
  );
  return full.sort((a, b) => b.size - a.size)[0] ?? null;
}

/** "z:/work/shop/.git" is called "shop". */
export const projectName = (key: string): string => key.replace(/\/?\.git$/, "").split("/").at(-1) || key;

/** The row in a chat that says what was recorded there: 「기억함」 or 「기억 후보」. */
export const MEMORY_ROW = { kind: "memory", version: 1 } as const;
export const MemoryRowSchema = z.object({
  /** The timeline ID of the row, which its renderer is not given: a press names the row that is to show the new state. */
  rowId: z.string(),
  /** What was recorded, for when the entry is gone. */
  text: z.string(),
  entry: MemoryEntrySchema.nullable(),
  /** On a candidate: the text it would take the place of. */
  replacing: z.string().optional(),
  /** Shown again after a press that saw an older state: a second press would take back a change made elsewhere. */
  stale: z.boolean().optional(),
  /** Present when `forget_instruction` removed an entry: shows scope/quote and lets 「되돌리기」 restore it via `add`. */
  removed: z
    .object({
      category: MemoryCategorySchema,
      project: ProjectSchema,
      quote: z.string().optional(),
    })
    .optional(),
});
export type MemoryRow = z.infer<typeof MemoryRowSchema>;
