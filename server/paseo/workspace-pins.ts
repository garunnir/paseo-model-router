// Whether a workspace is pinned. The daemon is asked first, but it answers for active workspaces alone, and what it lists
// of archived ones says nothing of pins (0.23.2). So their own row in Paseo's database is read too, never written. Fails
// closed: what is not plainly said, or said differently by the two, counts as not known. Pinned is `pinnedAt` alone: an
// archived workspace can be pinned (138 were on 2027-01-01), so an archive says nothing of it.

import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { createHostClient } from "@getpaseo/client/node";
import { outside } from "../outside.ts";

export type PinState = "pinned" | "unpinned" | "unknown";

/** A workspace as the daemon answers for it: active ones alone, null for any other. */
export interface LiveWorkspace {
  pinnedAt?: string | null;
}
export interface PinSource {
  fetchWorkspace(workspaceId: string): Promise<LiveWorkspace | null>;
}

export const paseoDatabase = (): string => path.join(outside().paseoHome, "paseo.db");

interface WorkspaceRow {
  pinned: boolean;
  archived: boolean;
}

/** Null when there is no such row or it does not plainly say. Throws when the database cannot be read or has another shape. */
function readRow(workspaceId: string): WorkspaceRow | null {
  const db = new DatabaseSync(paseoDatabase(), { readOnly: true });
  try {
    // The type tells a pin that is null, which is a statement, from a key that is not there.
    const row = db
      .prepare("SELECT archived_at AS archivedAt, json_type(record_json, '$.pinnedAt') AS pinnedAt FROM workspaces WHERE workspace_id = ?")
      .get(workspaceId);
    if (!row || (row.pinnedAt !== "text" && row.pinnedAt !== "null")) return null;
    return { pinned: row.pinnedAt === "text", archived: row.archivedAt !== null };
  } finally {
    db.close();
  }
}

/** What the daemon said and the row, read now, say together. Either alone is enough for pinned; unpinned takes both. */
export function pinState(live: LiveWorkspace | null, workspaceId: string): PinState {
  if (live?.pinnedAt != null) return "pinned";
  const row = readRow(workspaceId);
  if (row?.pinned) return "pinned";
  if (!row || row.archived !== (live === null)) return "unknown";
  return live === null || live.pinnedAt === null ? "unpinned" : "unknown";
}

export type PinStream = Pick<ReturnType<typeof createHostClient>, "observeWorkspaces">;

/**
 * Says each time the daemon tells of a workspace that is pinned, so a pin that is soon taken back is known too, which a
 * look at the state now and then misses. It tells nothing of archived or background workspaces. `started` = it tells from now on,
 * after each connection: what changed before has to be looked up.
 */
export function followPins(daemon: PinStream, pinned: (workspaceId: string) => void, started: () => void): void {
  daemon.observeWorkspaces({ page: { limit: 1 } }).subscribe({
    snapshot: started,
    update: (message) => {
      if (message.type !== "workspace_update" || message.payload.kind !== "upsert") return;
      const { id, pinnedAt } = message.payload.workspace;
      if (pinnedAt != null) pinned(id);
    },
    error: (err) => console.error("[model-router] the daemon does not tell of pins, they are looked up every minute:", err),
  });
}
