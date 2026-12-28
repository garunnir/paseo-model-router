// Clears away the work page of a workspace the user let go of: seven days after the workspace was first seen unpinned,
// archived or not, its page is deleted, unless it was seen pinned again meanwhile. Never on a guess: a workspace the
// snapshot does not plainly name, a file or a daemon that does not answer, keeps its page and its mark as they are.
// What the grace starts and ends by is `pinnedAt` alone (`paseo/workspace-snapshot.ts`).

import { withDaemon } from "../paseo/daemon-client.ts";
import { type PinState, pinStateOf, readWorkspaceSnapshot, rowOf, type WorkspaceRow } from "../paseo/workspace-snapshot.ts";
import { clearMark, expireWorkPage, markUnpinned, pagesAndMarks, readMark, readWorkPage } from "./work-pages.ts";

export const GRACE_MS = 7 * 24 * 60 * 60 * 1000;

type Step = "keep" | "start" | "cancel" | "expire";

/** `mark` = when the workspace was first seen unpinned, in ms; NaN when the mark cannot be read as a time, which keeps the page. */
function nextStep(seen: PinState, mark: number | null, now: number): Step {
  if (seen === "pinned") return mark === null ? "keep" : "cancel";
  if (seen === "unknown") return "keep";
  if (mark === null) return "start";
  return now - mark >= GRACE_MS ? "expire" : "keep";
}

/** A workspace as the daemon answers for it: active ones alone, null for any other. */
export interface LiveWorkspace {
  pinnedAt?: string | null;
}

/**
 * What the daemon, asked first, and the snapshot, read after it, say together of a page whose grace is over: unknown
 * unless both plainly agree. The daemon has the last word on an active workspace being pinned; on an archived one it has
 * none, and the snapshot is all there is.
 */
function confirmedPin(live: LiveWorkspace | null, row: WorkspaceRow | null): PinState {
  // Either positive observation cancels the old grace, including a repin while the daemon was answering.
  if (row?.pinned || live?.pinnedAt != null) return "pinned";
  if (!row || row.archived !== (live === null)) return "unknown";
  return live === null || live.pinnedAt === null ? "unpinned" : "unknown";
}

interface Daemon {
  fetchWorkspace(workspaceId: string): Promise<LiveWorkspace | null>;
}
type Connect = <T>(clientId: string, use: (daemon: Daemon) => Promise<T>) => Promise<T>;

// Date.parse also accepts partial dates such as "0" (January 2000). Only accept what the writer emits.
function markedAt(mark: string): number {
  const time = Date.parse(mark);
  return Number.isFinite(time) && new Date(time).toISOString() === mark ? time : NaN;
}

/** A file notification can cancel an old grace, never delete a page or move a deadline earlier. */
export async function cancelRepinned(): Promise<void> {
  const { marks } = await pagesAndMarks();
  if (!marks.length) return;
  const snapshot = await readWorkspaceSnapshot();
  for (const id of marks) {
    if (pinStateOf(snapshot, id) === "pinned") await clearMark(id);
  }
}

/** One round. Throws when the snapshot cannot be read at its start, having changed nothing but marks without a page. */
export async function sweepWorkPages(connect: Connect = withDaemon, now: () => number = Date.now): Promise<void> {
  const { pages, marks } = await pagesAndMarks();
  for (const id of marks.filter((id) => !pages.includes(id))) await clearMark(id);
  if (pages.length === 0) return;
  const snapshot = await readWorkspaceSnapshot();
  const due: { id: string; mark: string; revision: string }[] = [];
  for (const id of pages) {
    try {
      const mark = await readMark(id);
      const step = nextStep(pinStateOf(snapshot, id), mark === null ? null : markedAt(mark), now());
      if (step === "start") await markUnpinned(id, new Date(now()).toISOString());
      else if (step === "cancel") await clearMark(id);
      else if (step === "expire" && mark !== null) due.push({ id, mark, revision: (await readWorkPage(id)).revision });
    } catch (err) {
      console.error(`[model-router] the work page of ${id} is left as it is:`, err);
    }
  }
  if (due.length === 0) return;
  await connect("model-router-pages", async (daemon) => {
    for (const { id, mark, revision } of due) {
      try {
        // Keep the network outside the write queue. Read the snapshot last, inside it.
        const live = await daemon.fetchWorkspace(id);
        const deleted = await expireWorkPage(id, mark, revision, async () =>
          confirmedPin(live, rowOf(await readWorkspaceSnapshot(), id)));
        if (deleted) console.log(`[model-router] the work page of ${id} is deleted: its workspace was unpinned since ${mark}`);
      } catch (err) {
        console.error(`[model-router] expiry check failed for ${id}:`, err);
      }
    }
  });
}
