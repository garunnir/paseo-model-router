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
import { previewOf } from "./preview-of.ts";
import { limitModelRows } from "./web/model-rows.ts";

export const PREVIEW_KEY = ["model-router", "preview"];

/** The saved roster; line names without pictures until it has loaded. */
export function useRoster(): Roster {
  const settings = useSettings(rosterSettings);
  return settings.status === "ready" ? settings.values : EMPTY_ROSTER;
}

/** Loads the profiles again when Paseo's config is written. Screens mounted together share one request. */
function useProfileChanges() {
  const queryClient = useQueryClient();
  useSubscription(configWrittenSubscription, {}, () => {
    void queryClient.invalidateQueries({ queryKey: PREVIEW_KEY }, { cancelRefetch: false });
  });
}

/**
 * Profiles in priority order with their remaining quota, asked once per saved policy: after a save or a reset, here or
 * on another client, it is asked again. Only an answer computed from that policy is kept as its preview. Until it is
 * there the one of the policy before is shown: `isPreviewOf` tells them apart.
 */
export function useProfileRows(staleTime = 60_000) {
  useProfileChanges();
  const fetchPreview = useRpc(previewRouteRpc);
  const policy = useSettings(routerSettings);
  const revision = "revision" in policy ? policy.revision : null;
  return useQuery({
    queryKey: [...PREVIEW_KEY, revision],
    queryFn: async () => previewOf(revision, await fetchPreview({ refresh: false })),
    enabled: policy.status !== "loading",
    staleTime,
    placeholderData: (before) => before,
  });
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
