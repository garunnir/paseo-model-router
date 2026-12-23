// The preview as the screens get it: what is asked of the server, what is kept of its answers, and what a screen may
// do with what is held. No React here: preview-rows.test.ts replays the orders of events that went wrong before.

import type { QueryClient } from "@tanstack/react-query";
import type { PreviewSnapshot } from "../shared/route.ts";

const PREVIEW_KEY = ["model-router", "preview"];
const keyOf = (revision: string | null) => [...PREVIEW_KEY, revision];

/**
 * The profiles as every screen gets them. The preview is a copy of what the server computed from the saved policy,
 * Paseo's config and the usage; this says what a screen may do with the copy that is held.
 */
export interface ProfileRows {
  /** To show: the last answer that arrived. After a save it is the one for the policy before until the new one is there; after a failed read it stays. */
  shown: PreviewSnapshot | undefined;
  /**
   * To act on (save rules from it, pick a profile from it): the answer for the policy as saved now, read without error
   * since the last change we were told of (Paseo's config written, the usage fetched again).
   */
  current: PreviewSnapshot | undefined;
  /** Nothing to show yet. */
  loading: boolean;
  /** The last read for the saved policy failed. */
  failed: boolean;
}

/** The query for the preview of one saved policy. Only an answer computed from that policy is kept as its preview. */
export function previewQuery(revision: string | null, read: () => Promise<PreviewSnapshot>) {
  return {
    queryKey: keyOf(revision),
    queryFn: async (): Promise<PreviewSnapshot> => {
      const answer = await read();
      // Saved again, here or on another client, while this was on its way. Kept under this revision it would be shown
      // when the same policy is saved once more.
      if (answer.policyRevision !== revision) throw new Error("라우터 설정이 그사이 바뀌어 미리보기를 다시 읽습니다.");
      return answer;
    },
  };
}

/** What the screens may do with what is held now, for the policy saved as `revision`. */
export function profileRows(queryClient: QueryClient, revision: string | null): ProfileRows {
  const state = queryClient.getQueryState<PreviewSnapshot>(keyOf(revision));
  const failed = state?.status === "error";
  const current = state?.data && !failed && !state.isInvalidated ? state.data : undefined;
  const shown = state?.data ?? latestAnswer(queryClient);
  return { shown, current, loading: !shown && !failed, failed };
}

/** The answer that arrived last, whatever policy it was for: Paseo keeps those of the policies before for some minutes. */
function latestAnswer(queryClient: QueryClient): PreviewSnapshot | undefined {
  const answered = queryClient.getQueryCache().findAll({ queryKey: PREVIEW_KEY }).filter((query) => query.state.data !== undefined);
  answered.sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt);
  return answered[0]?.state.data as PreviewSnapshot | undefined;
}

const rereads = new WeakMap<QueryClient, { last: Promise<unknown>; next: Promise<void> | null }>();

/**
 * What is held was computed before something changed: Paseo's config was written, the usage was fetched again. Reads
 * under way are dropped, they may have read the state before, and one read is made from here on; until it is there
 * nothing is `current`. Callers that arrive before it starts share it. Rejects when that read fails.
 */
export function readAgain(queryClient: QueryClient): Promise<void> {
  const slot = rereads.get(queryClient) ?? { last: Promise.resolve(), next: null };
  rereads.set(queryClient, slot);
  slot.next ??= slot.last.then(() => {
    slot.next = null;
    const read = queryClient
      .cancelQueries({ queryKey: PREVIEW_KEY })
      .then(() => queryClient.invalidateQueries({ queryKey: PREVIEW_KEY }, { throwOnError: true }));
    slot.last = read.catch(() => {});
    return read;
  });
  return slot.next;
}
