import assert from "node:assert/strict";
import { CATEGORIES, type Category, type ProfileRole, type RuleLists } from "../../shared/policy.ts";
import type { RouterProfile } from "../../shared/route.ts";
import { NOT_URGENT } from "../../shared/urgent.ts";
import type { UrgentStore } from "../urgent/urgent-store.ts";
import { normalizeUsageReports } from "../usage/normalize.ts";

export const PROFILES: RouterProfile[] = [
  {
    id: "agy_claude",
    name: "Claude Opus 5.5 (Antigravity)",
    provider: "antigravity",
    model: "claude-opus-5-5",
    modeId: "full-access",
    thinkingOptionId: "high",
  },
  {
    id: "direct_claude",
    name: "Claude Opus 5.5",
    provider: "claude",
    model: "claude-opus-5-5",
    modeId: "bypassPermissions",
    thinkingOptionId: "high",
  },
  {
    id: "agy_neon",
    name: "Gemini 4 Neon (Antigravity)",
    provider: "antigravity",
    model: "gemini-4-neon",
    modeId: "full-access",
    thinkingOptionId: "high",
  },
  {
    id: "agy_carbon",
    name: "Gemini 4 Carbon",
    provider: "antigravity",
    model: "gemini-4-carbon",
    modeId: "full-access",
    thinkingOptionId: "high",
  },
  {
    id: "codex_luna",
    name: "Codex Luna",
    provider: "codex",
    model: "gpt-6-luna",
    modeId: "full-access",
    thinkingOptionId: "high",
  },
  {
    id: "opencode_neon",
    name: "Gemini 4 Neon (OpenCode)",
    provider: "opencode",
    model: "google-ai-plan/gemini-4-neon",
    modeId: "build",
    thinkingOptionId: "default",
  },
];

export function makeCliUsage(opts: {
  agy3p5h: number;
  agy3pWk: number;
  agyGem5h: number;
  agyGemWk: number;
  claude5h: number;
  claudeWk: number;
  codex30d?: number;
}) {
  return normalizeUsageReports([
    {
      sourceId: "claude",
      fetchedAt: "2026-12-11T03:00:00.000Z",
      report: {
        status: "available",
        windows: [
          { id: "five_hour", label: "Session", remainingPct: opts.claude5h, usedPct: 100 - opts.claude5h },
          { id: "weekly", label: "Weekly", remainingPct: opts.claudeWk, usedPct: 100 - opts.claudeWk },
          { id: "weekly_model_fable", label: "Weekly · Fable", remainingPct: 100, usedPct: 0 },
        ],
      },
    },
    {
      sourceId: "antigravity",
      fetchedAt: "2026-12-11T03:00:00.000Z",
      refresh: "manual",
      report: {
        status: "available",
        windows: [
          { id: "3p-5h", label: "Claude and GPT · 5h", remainingPct: opts.agy3p5h },
          { id: "3p-weekly", label: "Claude and GPT · Weekly", remainingPct: opts.agy3pWk },
          { id: "gemini-5h", label: "Gemini · 5h", remainingPct: opts.agyGem5h },
          { id: "gemini-weekly", label: "Gemini · Weekly", remainingPct: opts.agyGemWk },
        ],
      },
    },
    {
      sourceId: "codex",
      fetchedAt: "2026-12-11T03:00:00.000Z",
      report: {
        status: "available",
        windows: [{ id: "2592000s", label: "30-day", remainingPct: opts.codex30d ?? 95 }],
      },
    },
  ]);
}

export const NOW = Date.parse("2026-12-11T03:10:00.000Z");

export type RolesByCategory = Partial<Record<Category, ProfileRole[]>>;
/** The same order in every category; a profile is on where it is given roles. */
export const listsOf = (roles: Record<string, RolesByCategory>): RuleLists =>
  Object.fromEntries(
    CATEGORIES.map((category) => [
      category,
      Object.entries(roles).map(([profileId, own]) => ({ profileId, enabled: !!own[category], roles: own[category] ?? ["primary"] })),
    ]),
  ) as RuleLists;

/** For what is asked to route while no quota pool is mobilized. */
export const NOBODY_URGENT: UrgentStore = {
  read: async () => NOT_URGENT,
  pool: () => null,
  set: async () => assert.fail("nothing is mobilized here"),
  subscribe: () => () => {},
};
