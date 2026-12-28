// Whether a workspace is pinned, as Paseo keeps it in `projects/workspaces.v2.json`, archived workspaces included, which
// the daemon does not answer for. Fails closed: whatever is not plainly said there counts as not known. Pinned is
// `pinnedAt` alone: an archived workspace can be pinned (75 were on 2026-12-28), so an archive says nothing of it.

import { watch } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { outside } from "../outside.ts";

/** Both keys must be there: a missing one would read as null, which is a statement. */
const RowSchema = z.object({ workspaceId: z.string().min(1), pinnedAt: z.string().nullable(), archivedAt: z.string().nullable() });
const SnapshotSchema = z.array(RowSchema);

export interface WorkspaceRow {
  pinned: boolean;
  archived: boolean;
}
/** By workspace ID; "unclear" when the file names it more than once. */
export type WorkspaceSnapshot = ReadonlyMap<string, WorkspaceRow | "unclear">;
export type PinState = "pinned" | "unpinned" | "unknown";

export const snapshotFile = (): string => path.join(outside().paseoHome, "projects", "workspaces.v2.json");

/** Throws, with the reason, when the file cannot be read or does not have the shape it had on 2026-12-28. */
export async function readWorkspaceSnapshot(): Promise<WorkspaceSnapshot> {
  const rows = SnapshotSchema.parse(JSON.parse(await readFile(snapshotFile(), "utf8")));
  const byId = new Map<string, WorkspaceRow | "unclear">();
  for (const { workspaceId, pinnedAt, archivedAt } of rows) {
    byId.set(workspaceId, byId.has(workspaceId) ? "unclear" : { pinned: pinnedAt !== null, archived: archivedAt !== null });
  }
  return byId;
}

/** The row of a workspace; null when the file does not plainly say. */
export function rowOf(snapshot: WorkspaceSnapshot | null, workspaceId: string): WorkspaceRow | null {
  const row = snapshot?.get(workspaceId);
  return row && row !== "unclear" ? row : null;
}

export function pinStateOf(snapshot: WorkspaceSnapshot | null, workspaceId: string): PinState {
  const row = rowOf(snapshot, workspaceId);
  return row ? (row.pinned ? "pinned" : "unpinned") : "unknown";
}

/** Notice a short repin between sweeps. Watch the directory because Paseo replaces the file. */
export function watchWorkspacePins(onChange: () => Promise<void>): () => void {
  const file = snapshotFile();
  const failed = (err: unknown) => console.error("[model-router] workspace pin watch failed, periodic checks continue:", err);
  try {
    let pending: NodeJS.Timeout | undefined;
    const watcher = watch(path.dirname(file), (_event, name) => {
      if (name !== path.basename(file) || pending) return;
      pending = setTimeout(() => {
        pending = undefined;
        void onChange().catch(failed);
      }, 100);
    });
    watcher.on("error", failed);
    return () => {
      clearTimeout(pending);
      watcher.close();
    };
  } catch (err) {
    failed(err);
    return () => {};
  }
}
