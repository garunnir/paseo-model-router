// What the screens read from the server, one hook each. Screens mounted together share the requests.

import { useRpc, useSettings, useSubscription } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  configWrittenSubscription,
  pickerModelsSubscription,
  previewRouteRpc,
  rosterSettings,
  routerSettings,
  staffRecordRpc,
} from "../shared/contracts.ts";
import { EMPTY_ROSTER, type Roster } from "../shared/staff/roster.ts";
import type { PreviewSnapshot } from "../shared/route.ts";
import { isPreviewOf, previewOf } from "./preview-of.ts";
import { limitModelRows } from "./web/model-rows.ts";

export const PREVIEW_KEY = ["model-router", "preview"];

/** The saved roster; line names without pictures until it has loaded. */
export function useRoster(): Roster {
  const settings = useSettings(rosterSettings);
  return settings.status === "ready" ? settings.values : EMPTY_ROSTER;
}

/**
 * Loads the profiles again when Paseo's config is written. A read under way may have read the config before the
 * write, so it is dropped, not waited for: whatever is asked from here on reads it after. Screens mounted together
 * are each told; the reads they start replace one another and the last one stands.
 */
function useProfileChanges() {
  const queryClient = useQueryClient();
  useSubscription(configWrittenSubscription, {}, () => {
    void queryClient.cancelQueries({ queryKey: PREVIEW_KEY }).then(() => queryClient.invalidateQueries({ queryKey: PREVIEW_KEY }));
  });
}

/**
 * The profiles as every screen gets them. The preview is a copy of what the server computed from the saved policy,
 * Paseo's config and the usage; this is the one place that says what a screen may do with the copy it holds.
 */
export interface ProfileRows {
  /** To show. After a save, still the answer for the policy before until the new one is there. */
  shown: PreviewSnapshot | undefined;
  /** To act on (save rules from it, pick a profile from it): the answer for the policy as saved now, read without error. */
  current: PreviewSnapshot | undefined;
  /** Nothing to show yet. */
  loading: boolean;
  failed: boolean;
}

/**
 * Profiles in priority order with their remaining quota, asked once per saved policy: after a save or a reset, here or
 * on another client, it is asked again. Only an answer computed from that policy is kept as its preview.
 */
export function useProfileRows(staleTime = 60_000): ProfileRows {
  useProfileChanges();
  const fetchPreview = useRpc(previewRouteRpc);
  const policy = useSettings(routerSettings);
  const revision = "revision" in policy ? policy.revision : null;
  const query = useQuery({
    queryKey: [...PREVIEW_KEY, revision],
    queryFn: async () => previewOf(revision, await fetchPreview({ refresh: false })),
    enabled: policy.status !== "loading",
    staleTime,
    placeholderData: (before) => before,
  });
  return {
    shown: query.data,
    current: !query.isError && isPreviewOf(revision, query.data) ? query.data : undefined,
    loading: query.isPending,
    failed: query.isError,
  };
}

/** Keeps Paseo's model lists on the models the server names. Mounted with every composer. */
export function useProfileModelsOnly() {
  useSubscription(pickerModelsSubscription, {}, ({ models }) => limitModelRows(models));
}

/** Monthly regression counts, oldest month first. */
export function useMonthRecords() {
  const fetchRecord = useRpc(staffRecordRpc);
  return useQuery({
    queryKey: ["model-router", "months"],
    queryFn: () => fetchRecord({}),
    staleTime: 10 * 60_000,
  });
}
