// Whether somebody is kept from work by a reading of the usage that is too old for that: there may be quota again.

import type { RouterSettings } from "../../shared/policy.ts";
import type { RouterProfile } from "../../shared/route.ts";
import type { NormalizedUsageProvider } from "../../shared/usage.ts";
import { HELD_BACK_MS } from "../usage/shared-usage.ts";
import { evaluateAllCategories } from "./profile-rows.ts";

export function isHeldByOldReading(
  { profiles, disabledProviders, usage }: { profiles: readonly RouterProfile[]; disabledProviders: Iterable<string>; usage: readonly NormalizedUsageProvider[] },
  settings: RouterSettings,
  nowMs: number = Date.now(),
): boolean {
  return Object.values(evaluateAllCategories(profiles, new Set(disabledProviders), usage, settings, nowMs))
    .flat()
    .some(({ verdict, quota }) => verdict === "at-floor" && !(nowMs - Date.parse(quota.fetchedAt ?? "") <= HELD_BACK_MS));
}
