// What the screens read from the server, one hook each. Screens mounted together share the requests.

import { useRpc, useSettings, useSubscription } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  configWrittenSubscription,
  pickerModelsSubscription,
  previewRouteRpc,
  rosterSettings,
  routerSettings,
  staffRecordRpc,
  staffSpendRpc,
  urgentChangedSubscription,
} from "../shared/contracts.ts";
import { EMPTY_ROSTER, type Roster } from "../shared/staff/roster.ts";
import { changed, previewQuery, type ProfileRows, profileRows, savedAs, scheduleTurned, untilScheduleTurns } from "./preview-rows.ts";
import { limitModelRows } from "./web/model-rows.ts";

/** The saved roster; line names without pictures until it has loaded. */
export function useRoster(): Roster {
  const settings = useSettings(rosterSettings);
  return settings.status === "ready" ? settings.values : EMPTY_ROSTER;
}

/**
 * Profiles in priority order with their remaining quota. What is asked, what is held and what a screen may do with it
 * is said in one place, `preview-rows.ts`; this tells it what the screens hear of.
 */
export function useProfileRows(staleTime = 60_000): ProfileRows {
  const queryClient = useQueryClient();
  useSubscription(configWrittenSubscription, {}, () => changed(queryClient));
  useSubscription(urgentChangedSubscription, {}, () => changed(queryClient));
  const fetchPreview = useRpc(previewRouteRpc);
  const policy = useSettings(routerSettings);
  const revision = "revision" in policy ? policy.revision : null;
  useEffect(() => savedAs(queryClient, revision), [queryClient, revision]);
  useQuery({
    ...previewQuery(queryClient, () => fetchPreview({ refresh: false })),
    enabled: policy.status !== "loading",
    staleTime,
  });
  const rows = profileRows(queryClient, revision);
  const { shown } = rows;
  useEffect(() => {
    const wait = untilScheduleTurns(shown, Date.now());
    if (!shown || wait === null) return;
    const timer = setTimeout(() => scheduleTurned(queryClient, shown), wait);
    return () => clearTimeout(timer);
  }, [queryClient, shown]);
  return rows;
}

/** Keeps Paseo's model lists on the models the server names. Mounted with every composer. */
export function useProfileModelsOnly() {
  useSubscription(pickerModelsSubscription, {}, ({ models }) => limitModelRows(models));
}

/** What the employees' models have cost, where that is counted. Shown beside the quota; nothing is decided from it. */
export function useSpend() {
  const [date, setDate] = useState(() => new Date());
  const year = date.getFullYear();
  const month = date.getMonth();
  useEffect(() => {
    const next = new Date(year, month + 1, 1).getTime();
    // A month can exceed the maximum timer delay. Recheck at least daily.
    const timer = setTimeout(() => setDate(new Date()), Math.min(next - Date.now(), 86_400_000));
    return () => clearTimeout(timer);
  }, [date]);
  const fetchSpend = useRpc(staffSpendRpc);
  return useQuery({
    queryKey: ["model-router", "spend", year, month],
    queryFn: () => fetchSpend({}),
    staleTime: 5 * 60_000,
  });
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
