// Staff roster: one employee per model line. The line survives version bumps and is shared by every provider that runs it.

import { z } from "zod";
import { type EffectiveProfileRow, QUOTA_WINDOW_KINDS, type RouterProfile } from "./types.ts";

export const PORTRAIT_PATTERN = /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/]+=*$/;

export const StaffMemberSchema = z.object({
  /** Empty = not named yet; the line name is shown instead. */
  nickname: z.string().trim().max(24).default(""),
  /** Undefined = the draft in DEFAULT_SPECIALTY. */
  specialty: z.string().trim().max(80).optional(),
  /** Square picture as a data URL, scaled down before saving (client/web.ts). */
  portrait: z.string().max(400_000).regex(PORTRAIT_PATTERN).nullable().default(null),
});
export type StaffMember = z.infer<typeof StaffMemberSchema>;

export const RosterSchema = z.object({
  staff: z.record(z.string().min(1), StaffMemberSchema).default({}),
});
export type Roster = z.infer<typeof RosterSchema>;

export const EMPTY_ROSTER: Roster = RosterSchema.parse({});

/** Drafts taken from the notes of the Paseo agent profiles, not measured. The user edits them on the roster screen. */
const DEFAULT_SPECIALTY: Readonly<Record<string, string>> = {
  "claude-opus": "주 구현",
  "claude-fable": "어려운 문제 분석",
  "claude-sonnet": "가벼운 작업",
  "gemini-neon": "구현 대체",
  "gemini-carbon": "검토",
};

/** "anthropic/claude-opus-5-5-fast" and "claude-opus-5-6" are both "claude-opus"; "gpt-6.3-astra" is "gpt-astra". */
export function staffKey(model: string | null | undefined): string | null {
  const id = (model ?? "").trim().toLowerCase();
  const [family, ...rest] = id.slice(id.lastIndexOf("/") + 1).split(/[-_:\s]+/).filter(Boolean);
  if (!family || family === "default") return null;
  const line = rest.find((token) => !/^v?\d/.test(token));
  return line ? `${family}-${line}` : family;
}

const capitalize = (text: string) => (text === "gpt" ? "GPT" : text.charAt(0).toUpperCase() + text.slice(1));

export interface StaffCard {
  key: string;
  /** Nickname, or the line name ("Opus") until the user gives one. */
  name: string;
  nickname: string;
  /** "Claude Opus" */
  modelLabel: string;
  specialty: string;
  portrait: string | null;
}

export function staffCard(roster: Roster, key: string): StaffCard {
  const member = roster.staff[key];
  const words = key.split("-").map(capitalize);
  const nickname = member?.nickname ?? "";
  return {
    key,
    name: nickname || words[words.length - 1],
    nickname,
    modelLabel: words.join(" "),
    specialty: member?.specialty ?? DEFAULT_SPECIALTY[key] ?? "",
    portrait: member?.portrait ?? null,
  };
}

/** Every employee: lines of the agent profiles in their order, then lines the user edited that no profile runs any more. */
export function staffKeys(roster: Roster, models: readonly (string | null)[]): string[] {
  const keys = models.map(staffKey).filter((key): key is string => key !== null);
  return [...new Set([...keys, ...Object.keys(roster.staff)])];
}

/** Nickname first, then model label, key or line name. Null when nobody or more than one employee matches. */
export function findStaff(cards: readonly StaffCard[], query: string): StaffCard | null {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return null;
  const named = cards.filter((card) => card.nickname.toLowerCase() === wanted);
  const matches = named.length > 0
    ? named
    : cards.filter((card) =>
        [card.key, card.modelLabel.toLowerCase(), card.key.slice(card.key.indexOf("-") + 1)].includes(wanted),
      );
  return matches.length === 1 ? matches[0] : null;
}

/** The employee a model label such as "Opus 5.6" or "GPT-6.3-Astra" names; null when unclear. */
export function staffKeyOfLabel(label: string, keys: readonly string[]): string | null {
  const words = label.toLowerCase().split(/[^a-z]+/);
  const matches = keys.filter((key) => words.includes(key.slice(key.indexOf("-") + 1)));
  return matches.length === 1 ? matches[0] : null;
}

export const isUsable = (row: EffectiveProfileRow) => !row.providerBlocked && !row.providerDisabledInConfig;

export const isAtFloor = (row: EffectiveProfileRow) =>
  QUOTA_WINDOW_KINDS.some((kind) => {
    const left = row.remaining[kind];
    return left !== null && left <= row.thresholds[kind];
  });

/**
 * The profile an employee works with when the user picks them by hand; `rows` are theirs, in priority order.
 * Quota left comes first, then the chat's own provider (`stayOn`: no history handover), then the routing switch.
 */
export function profileFor(rows: readonly EffectiveProfileRow[], stayOn: string | null): EffectiveProfileRow | null {
  const score = (row: EffectiveProfileRow) =>
    (isAtFloor(row) ? 0 : 4) + (row.profile.provider === stayOn ? 2 : 0) + (row.rule.enabled ? 1 : 0);
  return rows.filter(isUsable).reduce<EffectiveProfileRow | null>(
    (best, row) => (best && score(best) >= score(row) ? best : row),
    null,
  );
}

type ProfileOptions = Record<string, z.core.util.JSONType>;

/** The part of Paseo's PluginComposer used here; shared code cannot import the client module, not even its types. */
interface ProfileTarget {
  readonly agent: { readonly provider: string | null };
  setProvider(provider: string): Promise<void>;
  setModel(modelId: string): Promise<void>;
  setMode(modeId: string): Promise<void>;
  setThinking(thinkingOptionId: string): Promise<void>;
  setOptions(patch: ProfileOptions): Promise<void>;
}

/**
 * Applies an agent profile field by field. Provider and model come first: each resets what depends on it.
 * Options another of `profiles` sets on this provider are cleared, or they would stay on from the last pick.
 */
export async function applyThroughComposer(
  composer: ProfileTarget,
  profile: RouterProfile,
  profiles: readonly RouterProfile[],
): Promise<void> {
  if (profile.provider !== composer.agent.provider) await composer.setProvider(profile.provider);
  if (profile.model) await composer.setModel(profile.model);
  if (profile.modeId) await composer.setMode(profile.modeId);
  if (profile.thinkingOptionId) await composer.setThinking(profile.thinkingOptionId);
  const cleared = profiles
    .filter((other) => other.provider === profile.provider)
    .flatMap((other) => Object.keys(other.options ?? {}).map((key) => [key, null] as const));
  const options = { ...Object.fromEntries(cleared), ...profile.options } as ProfileOptions;
  if (Object.keys(options).length > 0) await composer.setOptions(options);
}
