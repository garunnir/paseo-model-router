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
import { previewQuery, type ProfileRows, profileRows, readAgain } from "./preview-rows.ts";
import { limitModelRows } from "./web/model-rows.ts";

/** The saved roster; line names without pictures until it has loaded. */
export function useRoster(): Roster {
  const settings = useSettings(rosterSettings);
  return settings.status === "ready" ? settings.values : EMPTY_ROSTER;
}

/** Loads the profiles again when Paseo's config is written; a failure shows as `failed`. */
function useProfileChanges() {
  const queryClient = useQueryClient();
  useSubscription(configWrittenSubscription, {}, () => void readAgain(queryClient).catch(() => {}));
}

/**
 * Profiles in priority order with their remaining quota, asked once per saved policy: after a save or a reset, here or
 * on another client, it is asked again. What a screen may do with the answers is said in one place, `profileRows`.
 */
export function useProfileRows(staleTime = 60_000): ProfileRows {
  useProfileChanges();
  const queryClient = useQueryClient();
  const fetchPreview = useRpc(previewRouteRpc);
  const policy = useSettings(routerSettings);
  const revision = "revision" in policy ? policy.revision : null;
  // Renders again on every change of the query; the screens get what `profileRows` reads from the cache.
  useQuery({
    ...previewQuery(revision, () => fetchPreview({ refresh: false })),
    enabled: policy.status !== "loading",
    staleTime,
    notifyOnChangeProps: "all",
  });
  return profileRows(queryClient, revision);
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
