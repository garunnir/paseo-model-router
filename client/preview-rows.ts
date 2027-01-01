// The preview as the screens get it: what is asked of the server, what is held of its answers, and what a screen may
// do with what is held. No React here: preview-rows.test.ts replays the orders of events that went wrong before, and
// shuffles them.
//
// One cache entry holds the last answer, with two stamps. The server says which saved policy it computed from. We
// note how many changes we had been told of when we asked. An answer is acted on only while both still hold.

import type { QueryClient } from "@tanstack/react-query";
import type { PreviewSnapshot } from "../shared/route.ts";

const PREVIEW_KEY = ["model-router", "preview"];

/** An answer, and how many changes we had been told of when it was asked for. */
interface Held {
  answer: PreviewSnapshot;
  asked: number;
}

interface Told {
  /** Changes we were told of: the policy saved (as this client hears of it), Paseo's config written, a pool mobilized or not any more, the usage fetched again, a schedule turned. */
  changes: number;
  /** The saved policy as this client holds it. */
  revision: string | null;
}

const told = new WeakMap<QueryClient, Told>();
function toldOf(queryClient: QueryClient): Told {
  let state = told.get(queryClient);
  if (!state) told.set(queryClient, (state = { changes: 0, revision: null }));
  return state;
}

/**
 * The profiles as every screen gets them. The preview is a copy of what the server computed from the saved policy,
 * Paseo's config and the usage; this says what a screen may do with the copy that is held.
 */
export interface ProfileRows {
  /** To show: the last answer that arrived. It stays after a save, until the new one is there, and after a failed read. */
  shown: PreviewSnapshot | undefined;
  /**
   * To act on (save rules from it, pick a profile from it): the answer for the policy as saved now, asked for after
   * the last change we were told of and read without error.
   */
  current: PreviewSnapshot | undefined;
  /** Nothing to show yet. */
  loading: boolean;
  /** The last read failed. */
  failed: boolean;
}

/** The one query for the preview: every option of it, so that the test asks exactly as the screens do. */
export function previewQuery(queryClient: QueryClient, read: () => Promise<PreviewSnapshot>) {
  return {
    queryKey: PREVIEW_KEY,
    queryFn: async (): Promise<Held> => {
      const state = toldOf(queryClient);
      const asked = state.changes;
      const answer = await read();
      // Saved on another client and we have not heard yet. When it is saved back before we do, the revision we hold
      // never changes and nothing asks again: held, this would stand as the last word; refused, the read is tried again.
      if (answer.policyRevision !== state.revision) throw new Error("라우터 설정이 그사이 바뀌어 미리보기를 다시 읽습니다.");
      return { answer, asked };
    },
    // The daemon is reached over Paseo's own connection: whether the browser thinks it is online says nothing.
    networkMode: "always" as const,
    // The screens read the cache through `profileRows`, so they render again on every change of the query.
    notifyOnChangeProps: "all" as const,
  };
}

/** What the screens may do with what is held now; `revision` is the saved policy as the screen holds it. */
export function profileRows(queryClient: QueryClient, revision: string | null): ProfileRows {
  const state = queryClient.getQueryState<Held>(PREVIEW_KEY);
  const held = state?.data;
  const failed = state?.status === "error";
  const ours = held && !failed && held.asked === toldOf(queryClient).changes && held.answer.policyRevision === revision;
  return { shown: held?.answer, current: ours ? held.answer : undefined, loading: !held && !failed, failed };
}

/**
 * We are told that something the preview was computed from has changed. From this call on nothing held is `current`.
 * Reads under way are dropped, they may have read the state before, and the preview is read again. Changes told
 * together share that read: one still under way when it is asked for was started after the last of them.
 */
export function changed(queryClient: QueryClient): void {
  toldOf(queryClient).changes += 1;
  void queryClient
    .cancelQueries({ queryKey: PREVIEW_KEY })
    .then(() => queryClient.invalidateQueries({ queryKey: PREVIEW_KEY }, { cancelRefetch: false }));
}

/** In how many ms a schedule turns that `shown` tells of, a second late to be past it; null = none does. Past already = the server's clock is behind ours. */
export function untilScheduleTurns(shown: PreviewSnapshot | undefined, nowMs: number): number | null {
  const turns = shown?.effectiveRows.flatMap(({ schedule }) => schedule?.nextChangeAt ?? []) ?? [];
  if (turns.length === 0) return null;
  const next = Math.min(...turns);
  return next > nowMs ? next - nowMs + 1000 : 15_000;
}

/** A schedule told of in `shown` has turned, which is a change like any other. Every screen waits for it by itself: the first one tells. */
export function scheduleTurned(queryClient: QueryClient, shown: PreviewSnapshot): void {
  const held = queryClient.getQueryState<Held>(PREVIEW_KEY)?.data;
  if (held?.answer === shown && held.asked === toldOf(queryClient).changes) changed(queryClient);
}

/** The screens hold the policy as saved under `revision`. Hearing of another one is a change like any other. */
export function savedAs(queryClient: QueryClient, revision: string | null): void {
  const state = toldOf(queryClient);
  if (state.revision === revision) return;
  state.revision = revision;
  changed(queryClient);
}

/**
 * Has the daemon fetch the usage again (`forcedRead`), then reads the preview again. The answer of the forced read is
 * not held: it read the policy and the config before the usage came back. Resolves when an answer asked for after it
 * is held, rejects when either read fails. With no screen looking there is no answer to wait for: the next one to
 * open reads.
 */
export async function refreshUsage(queryClient: QueryClient, forcedRead: () => Promise<unknown>): Promise<void> {
  await forcedRead();
  const cache = queryClient.getQueryCache();
  const errorsBefore = queryClient.getQueryState(PREVIEW_KEY)?.errorUpdateCount ?? 0;
  changed(queryClient);
  await new Promise<void>((resolve, reject) => {
    const look = () => {
      const query = cache.find<Held>({ queryKey: PREVIEW_KEY });
      const state = query?.state;
      const settled =
        state?.data?.asked === toldOf(queryClient).changes ||
        // No screen is looking any more and no read is under way: nothing will be read until one opens.
        !query || (!query.isActive() && query.state.fetchStatus === "idle");
      const failed = state?.fetchStatus === "idle" && state.status === "error" && state.errorUpdateCount > errorsBefore;
      if (!settled && !failed) return;
      stop();
      if (failed) reject(state.error);
      else resolve();
    };
    const stop = cache.subscribe(look);
    look();
  });
}
