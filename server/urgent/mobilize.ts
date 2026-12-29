// Starts and ends the mobilization of a quota pool. It ends by itself when nobody of the pool may get work any more.

import { createPaseoApi, type PaseoApi } from "@getpaseo/client";
import type { RouterSettings } from "../../shared/policy.ts";
import { quotaPoolKey } from "../../shared/quota-pools.ts";
import { urgentRevision, type UrgentState } from "../../shared/urgent.ts";
import { withDaemon } from "../paseo/daemon-client.ts";
import { type DaemonState, fetchDaemonState } from "../paseo/daemon-state.ts";
import type { SettingsCache } from "../paseo/settings-cache.ts";
import { startRepeating } from "../repeating.ts";
import { evaluateAllCategories } from "../routing/profile-rows.ts";
import type { UrgentStore } from "./urgent-store.ts";

/** ready = somebody of the pool may get work; unknown = its usage could not be read, which says nothing; spent = neither. */
function poolStanding(poolKey: string, { profiles, disabledProviders, usage }: DaemonState, settings: RouterSettings): "ready" | "unknown" | "spent" {
  const verdicts = Object.values(evaluateAllCategories(profiles, disabledProviders, usage, settings))
    .flat()
    .filter(({ profile }) => quotaPoolKey(profile.provider, profile.model) === poolKey)
    .map(({ verdict }) => verdict);
  if (verdicts.includes("ok")) return "ready";
  return verdicts.includes("usage-unknown") ? "unknown" : "spent";
}

/** Ends the mobilization of a spent pool. `seen` was read before `state` was: an activation made since is left alone. */
export async function endWhenSpent(urgent: UrgentStore, seen: UrgentState, state: DaemonState, settings: RouterSettings): Promise<void> {
  if (seen.activePoolKey === null || poolStanding(seen.activePoolKey, state, settings) !== "spent") return;
  await urgent.set(null, urgentRevision(seen)).catch((err) => console.error("[model-router] urgent mobilization not ended:", err));
}

export async function setUrgent(
  { urgent, policy, paseo }: { urgent: UrgentStore; policy: SettingsCache<RouterSettings>; paseo: PaseoApi },
  { activePoolKey, expectedRevision }: { activePoolKey: string | null; expectedRevision: string },
): Promise<{ status: "set" | "conflict" | "refused"; urgent: UrgentState; reason?: string }> {
  const answer = async (status: "set" | "conflict" | "refused", reason?: string) => ({ status, urgent: await urgent.read(), ...(reason ? { reason } : {}) });
  if (activePoolKey !== null) {
    const state = await fetchDaemonState(paseo);
    const settings = await policy.read();
    if (!settings) return answer("refused", "라우터 설정을 읽지 못했습니다.");
    const standing = poolStanding(activePoolKey, state, settings);
    if (standing === "unknown") return answer("refused", "이 풀의 사용량을 확인할 수 없습니다.");
    if (standing === "spent") return answer("refused", "이 풀에는 지금 투입할 수 있는 직원이 없습니다.");
  }
  return (await urgent.set(activePoolKey, expectedRevision))
    ? answer("set")
    : answer("conflict", "그사이 긴급 투입 상태가 바뀌었습니다. 확인하고 다시 눌러 주세요.");
}

const CHECK_MS = 5 * 60_000;

/** With no screen open and nobody routed, a pool could run out and fill up again unseen. The daemon is asked only while one is mobilized. */
export function watchUrgent(urgent: UrgentStore, policy: SettingsCache<RouterSettings>): () => void {
  const check = async () => {
    const seen = await urgent.read();
    if (seen.activePoolKey === null) return;
    await withDaemon("model-router-urgent", async (daemon) => {
      const state = await fetchDaemonState(createPaseoApi(daemon));
      const settings = await policy.read();
      if (settings) await endWhenSpent(urgent, seen, state, settings);
    });
  };
  return startRepeating("urgent mobilization check", check, { firstDelayMs: CHECK_MS, intervalMs: CHECK_MS });
}
