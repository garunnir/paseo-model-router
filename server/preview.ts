// What the screens show: the profiles with their quota, and whom each seat would get right now.

import type { PaseoApi } from "@getpaseo/client";
import { CATEGORIES, type Category, type ProfileRole, ProfileRoleSchema, type RouterSettings } from "../shared/policy.ts";
import { type PreviewSnapshot, type RouteAnswer, toAnswer } from "../shared/route.ts";
import { fetchDaemonState } from "./paseo/daemon-state.ts";
import type { SettingsCache } from "./paseo/settings-cache.ts";
import { evaluateProfiles } from "./routing/profile-rows.ts";
import { computePoolRemaining } from "./routing/quota-floors.ts";
import { selectModels } from "./routing/select-models.ts";

export async function previewRoute(
  policy: SettingsCache<RouterSettings>,
  paseo: PaseoApi,
  refresh: boolean,
): Promise<PreviewSnapshot> {
  const settings = await policy.read();
  if (!settings) throw new Error("라우터 설정을 읽지 못했습니다.");
  const state = await fetchDaemonState(paseo, refresh);
  const nowMs = Date.now();
  const common = {
    profiles: state.profiles,
    disabledProviders: state.disabledProviders,
    usage: state.usage,
    settings,
    nowMs,
  };
  const answer = (category: Category, role: ProfileRole) => toAnswer(selectModels({ ...common, category, role }));
  const byRole = (category: Category) =>
    Object.fromEntries(ProfileRoleSchema.options.map((role) => [role, answer(category, role)])) as Record<ProfileRole, RouteAnswer>;

  return {
    fetchedAt: new Date(nowMs).toISOString(),
    knownProviders: state.knownProviders,
    disabledProviders: Array.from(state.disabledProviders).sort(),
    effectiveRows: evaluateProfiles(state.profiles, state.disabledProviders, state.usage, settings, nowMs).map(
      ({ quota: _quota, floorReason: _reason, ...row }) => row,
    ),
    poolRemaining: computePoolRemaining(state.knownProviders, state.usage, settings, nowMs),
    decisions: Object.fromEntries(CATEGORIES.map((category) => [category, byRole(category)])) as PreviewSnapshot["decisions"],
  };
}
