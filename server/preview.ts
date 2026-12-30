// What the screens show: the profiles with their quota, and whom each seat would get right now.

import type { PaseoApi } from "@getpaseo/client";
import { CATEGORIES, type Category, type ProfileRole, ProfileRoleSchema, type RouterSettings } from "../shared/policy.ts";
import { type EffectiveProfileRow, type PreviewSnapshot, type RouteAnswer, toAnswer } from "../shared/route.ts";
import { fetchDaemonConfig, usageOrNone } from "./paseo/daemon-state.ts";
import type { SettingsCache } from "./paseo/settings-cache.ts";
import { evaluateAllCategories, type EvaluatedProfile, rowsForAnyWork } from "./routing/profile-rows.ts";
import { computePoolWindows, remainingOf } from "./routing/quota-floors.ts";
import { selectModels } from "./routing/select-models.ts";
import { listTakeovers } from "./routing/takeovers.ts";
import { endWhenSpent } from "./urgent/mobilize.ts";
import type { UrgentStore } from "./urgent/urgent-store.ts";
import type { SharedUsage } from "./usage/shared-usage.ts";

export async function previewRoute(
  policy: SettingsCache<RouterSettings>,
  urgent: UrgentStore,
  shared: SharedUsage,
  paseo: PaseoApi,
  refresh: boolean,
): Promise<PreviewSnapshot> {
  const saved = await policy.readSaved();
  if (!saved) throw new Error("라우터 설정을 읽지 못했습니다.");
  const settings = saved.values;
  const seen = await urgent.read();
  const [config, usage] = await Promise.all([fetchDaemonConfig(paseo), usageOrNone(shared.read(paseo, { refresh, live: seen.activePoolKey !== null }))]);
  const state = {...config, usage};
  await endWhenSpent(urgent, seen, state, settings);
  const mobilized = await urgent.read();
  const nowMs = Date.now();
  const common = {
    profiles: state.profiles,
    disabledProviders: state.disabledProviders,
    usage: state.usage,
    settings,
    urgentPool: mobilized.activePoolKey,
    nowMs,
  };
  const answer = (category: Category, role: ProfileRole) => toAnswer(selectModels({ ...common, category, role }));
  const byRole = (category: Category) =>
    Object.fromEntries(ProfileRoleSchema.options.map((role) => [role, answer(category, role)])) as Record<ProfileRole, RouteAnswer>;

  const rows = evaluateAllCategories(state.profiles, state.disabledProviders, state.usage, settings, nowMs);
  const poolWindows = computePoolWindows(state.knownProviders, state.usage, settings, nowMs);
  const toShow = ({ quota: _quota, floorReason: _reason, ...row }: EvaluatedProfile): EffectiveProfileRow => row;

  return {
    fetchedAt: new Date(nowMs).toISOString(),
    policyRevision: saved.revision,
    knownProviders: state.knownProviders,
    disabledProviders: Array.from(state.disabledProviders).sort(),
    rows: Object.fromEntries(CATEGORIES.map((category) => [category, rows[category].map(toShow)])) as PreviewSnapshot["rows"],
    effectiveRows: rowsForAnyWork(rows).map(toShow),
    poolRemaining: Object.fromEntries(Object.entries(poolWindows).map(([key, windows]) => [key, remainingOf(windows)])),
    poolWindows,
    urgent: mobilized,
    decisions: Object.fromEntries(CATEGORIES.map((category) => [category, byRole(category)])) as PreviewSnapshot["decisions"],
    takeovers: settings.midSessionSwitch === "handover" ? listTakeovers(common) : [],
  };
}
