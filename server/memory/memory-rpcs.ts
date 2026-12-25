// What the memory screen and the rows in a chat ask of the server.

import type { PaseoApi } from "@getpaseo/client";
import type { input, output } from "zod";
import type { memoryChangeRpc, memoryListRpc } from "../../shared/contracts.ts";
import { MEMORY_ROW, type MemoryRow, replacedBy } from "../../shared/memory.ts";
import type { MemoryStore } from "./memory-store.ts";
import { projectKey } from "./project-key.ts";

/** The projects are those of Paseo and those an entry is for. */
export async function listMemory(store: MemoryStore, paseo: PaseoApi): Promise<output<typeof memoryListRpc.output>> {
  const [entries, known] = await Promise.all([
    store.read(),
    paseo.projects.list().then(
      ({ projects }) => Promise.all(projects.map(({ projectRootPath }) => projectKey(projectRootPath).catch(() => null))),
      (err: unknown) => {
        console.error("[model-router] projects not listed for the memory screen:", err);
        return [];
      },
    ),
  ]);
  const keys = [...known, ...entries.map(({ project }) => project)].filter((key) => key !== null);
  return { entries, projects: [...new Set(keys)].sort() };
}

/** Shows the row of an entry in a chat, or shows it again: the same `rowId` replaces it. */
export async function showMemoryRow(
  store: MemoryStore,
  paseo: PaseoApi,
  agentId: string,
  { rowId, text, entry, stale, removed }: Omit<MemoryRow, "replacing">,
): Promise<void> {
  const target = entry?.replaces === undefined ? undefined : replacedBy(await store.read(), entry);
  const row: MemoryRow = { rowId, text, entry, replacing: target?.text, stale, removed };
  // Through JSON, so that a key without a value is left out.
  const data = JSON.parse(JSON.stringify(row));
  await paseo.agents.ref(agentId).timeline.append({ type: "plugin", id: rowId, ...MEMORY_ROW, data });
}

export async function changeMemory(
  store: MemoryStore,
  paseo: PaseoApi,
  { change, row }: input<typeof memoryChangeRpc.input>,
): Promise<output<typeof memoryChangeRpc.output>> {
  const result = await store.change(change);
  // Also after a refusal: the row was an old one, and now shows what there is.
  if (row) {
    const stale = result.status === "refused" && "rev" in change && result.entry?.rev !== change.rev;
    await showMemoryRow(store, paseo, row.agentId, { ...row, entry: result.entry, ...(stale ? { stale } : {}) }).catch((err: unknown) =>
      console.error("[model-router] memory row not updated:", err),
    );
  }
  return result.status === "done" ? { status: "done" } : { status: "refused", reason: result.reason };
}
