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
 * Profiles in priority order with their remaining quota. An answer belongs to the policy it was asked under: after a
 * save or a reset, here or on another client, it is asked again, and a late answer for the policy before stays apart.
 * Until the new one is there the one before is shown.
 */
export function useProfileRows(staleTime = 60_000) {
  useProfileChanges();
  const fetchPreview = useRpc(previewRouteRpc);
  const policy = useSettings(routerSettings);
  return useQuery({
    queryKey: [...PREVIEW_KEY, "revision" in policy ? policy.revision : null],
    queryFn: () => fetchPreview({ refresh: false }),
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
