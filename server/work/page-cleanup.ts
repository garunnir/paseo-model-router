// Clears away the work page of a workspace the user let go of: seven days after the workspace was first seen unpinned,
// archived or not, its page is deleted, unless it was seen pinned again meanwhile. Never on a guess: a workspace of which
// the pin is not plainly known, a daemon or a database that does not answer, keeps its page and its mark as they are.
// What the grace starts and ends by is `pinnedAt` alone (`paseo/workspace-pins.ts`).

import { followDaemon, withDaemon } from "../paseo/daemon-client.ts";
import { followPins, type PinSource, type PinState, type PinStream, pinState } from "../paseo/workspace-pins.ts";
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

type Connect = <T>(clientId: string, use: (daemon: PinSource) => Promise<T>) => Promise<T>;

// Date.parse also accepts partial dates such as "0" (January 2000). Only accept what the writer emits.
function markedAt(mark: string): number {
  const time = Date.parse(mark);
  return Number.isFinite(time) && new Date(time).toISOString() === mark ? time : NaN;
}

/** Looks for repins between two sweeps, also of archived workspaces. It can cancel an old grace, never delete a page or move a deadline earlier. */
export async function cancelRepinned(connect: Connect = withDaemon): Promise<void> {
  const { marks } = await pagesAndMarks();
  if (!marks.length) return;
  await connect("model-router-pins", async (daemon) => {
    for (const id of marks) {
      try {
        const mark = await readMark(id);
        if (pinState(await daemon.fetchWorkspace(id), id, mark) === "pinned") await clearMark(id);
      } catch {
        // The sweep meets the same failure and logs it, fifteen times less often.
      }
    }
  });
}

type Follow = (clientId: string, follow: (daemon: PinStream) => void, failed: (err: unknown) => void) => () => void;

/** Cancels an old grace at the moment of a repin: a workspace unpinned again a second later gets seven new days. Returns stop(). */
export function cancelOnRepin(follow: Follow = followDaemon, connect: Connect = withDaemon): () => void {
  const failed = (err: unknown) => console.error("[model-router] following the pins failed, they are looked up every minute:", err);
  return follow(
    "model-router-pin-stream",
    (daemon) => followPins(daemon, (id) => void clearMark(id).catch(failed), () => void cancelRepinned(connect).catch(failed)),
    failed,
  );
}

/** One round. Throws when the daemon cannot be reached, having changed nothing but marks without a page. */
export async function sweepWorkPages(connect: Connect = withDaemon, now: () => number = Date.now): Promise<void> {
  const { pages, marks } = await pagesAndMarks();
  for (const id of marks.filter((id) => !pages.includes(id))) await clearMark(id);
  if (pages.length === 0) return;
  await connect("model-router-pages", async (daemon) => {
    for (const id of pages) {
      try {
        // Both read before the daemon is asked: a page that changes meanwhile is not the one this decides on.
        const mark = await readMark(id);
        const { revision } = await readWorkPage(id);
        const live = await daemon.fetchWorkspace(id);
        const step = nextStep(pinState(live, id, mark), mark === null ? null : markedAt(mark), now());
        if (step === "start") await markUnpinned(id, new Date(now()).toISOString());
        else if (step === "cancel") await clearMark(id);
        else if (step === "expire" && mark !== null) {
          // The network stays outside the write queue. The row is read again, last, inside it.
          const deleted = await expireWorkPage(id, mark, revision, async () => pinState(live, id, mark));
          if (deleted) console.log(`[model-router] the work page of ${id} is deleted: its workspace was unpinned since ${mark}`);
        }
      } catch (err) {
        console.error(`[model-router] the work page of ${id} is left as it is:`, err);
      }
    }
  });
}
