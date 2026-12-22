// Staff roster: one employee per model version, whatever the provider. Versions are apart because each gets its own rules/<model>.md.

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

/** By model line. Drafts taken from the notes of the Paseo agent profiles, not measured. The user edits them on the roster screen. */
const DEFAULT_SPECIALTY: Readonly<Record<string, string>> = {
  "claude-opus": "주 구현",
  "claude-fable": "어려운 문제 분석",
  "claude-sonnet": "가벼운 작업",
  "gemini-neon": "구현 대체",
  "gemini-carbon": "검토",
};

/** "anthropic/claude-opus-5-5-fast" and "claude-opus-5-5" are both "claude-opus-5-5"; "gpt-6.3-astra" is "gpt-astra-6-3", "deepseek-v4.1-flash" is "deepseek-flash-4-1". */
export function staffKey(model: string | null | undefined): string | null {
  const id = (model ?? "").trim().toLowerCase();
  const [family, ...rest] = id.slice(id.lastIndexOf("/") + 1).split(/[-_:.\s[\]]+/).filter(Boolean);
  if (!family || family === "default") return null;
  const line = rest.find((token) => !/^v?\d/.test(token));
  // Six digits and more are a release date, not a version.
  const version = rest.map((token) => token.replace(/^v(?=\d)/, "")).filter((token) => /^\d{1,5}$/.test(token));
  return [family, ...(line ? [line] : []), ...version].join("-");
}

/** "claude-opus-5-6" is line "claude-opus", version [5, 6]. */
function splitKey(key: string): { line: string; version: number[] } {
  const words = key.split("-");
  const start = words.findIndex((word) => /^\d+$/.test(word));
  return start < 0
    ? { line: key, version: [] }
    : { line: words.slice(0, start).join("-"), version: words.slice(start).map(Number) };
}

const lineWord = (line: string) => line.slice(line.indexOf("-") + 1);

const capitalize = (text: string) => (text === "gpt" ? "GPT" : text.charAt(0).toUpperCase() + text.slice(1));

export interface StaffCard {
  key: string;
  /** Nickname, or line and version ("Opus 5.6") until the user gives one. */
  name: string;
  nickname: string;
  /** "Claude Opus 5.6" */
  modelLabel: string;
  specialty: string;
  portrait: string | null;
}

export function staffCard(roster: Roster, key: string): StaffCard {
  const member = roster.staff[key];
  const { line, version } = splitKey(key);
  const words = line.split("-").map(capitalize);
  const suffix = version.length > 0 ? ` ${version.join(".")}` : "";
  const nickname = member?.nickname ?? "";
  return {
    key,
    name: nickname || words[words.length - 1] + suffix,
    nickname,
    modelLabel: words.join(" ") + suffix,
    specialty: member?.specialty ?? DEFAULT_SPECIALTY[line] ?? "",
    portrait: member?.portrait ?? null,
  };
}

/** Every employee: the agent profiles' models in their order, then those the user described that no profile runs any more. */
export function staffKeys(roster: Roster, models: readonly (string | null)[]): string[] {
  const keys = models.map(staffKey).filter((key): key is string => key !== null);
  const described = Object.entries(roster.staff)
    .filter(([, member]) => member.nickname || member.portrait || member.specialty)
    .map(([key]) => key);
  return [...new Set([...keys, ...described])];
}

/** Nickname first, then a full name ("Opus 5.5"); a line alone ("Opus") means its newest version. Null when unclear. */
export function findStaff(cards: readonly StaffCard[], query: string): StaffCard | null {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return null;
  const only = (matches: readonly StaffCard[]) => (matches.length === 1 ? matches[0] : null);
  const named = cards.filter((card) => card.nickname.toLowerCase() === wanted);
  if (named.length > 0) return only(named);
  const full = cards.filter((card) => {
    const { line, version } = splitKey(card.key);
    return [card.key, card.modelLabel.toLowerCase(), `${lineWord(line)} ${version.join(".")}`].includes(wanted);
  });
  if (full.length > 0) return only(full);
  const sameLine = cards.filter((card) => {
    const { line } = splitKey(card.key);
    return [line, line.replaceAll("-", " "), lineWord(line)].includes(wanted);
  });
  if (new Set(sameLine.map((card) => splitKey(card.key).line)).size !== 1) return null;
  return sameLine.reduce((best, card) => (isNewer(card.key, best.key) ? card : best));
}

function isNewer(a: string, b: string): boolean {
  const [left, right] = [splitKey(a).version, splitKey(b).version];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/** The employee a model label such as "Opus 5.6" or "Gemini Neon" (no version) names; null when unclear. */
export function staffKeyOfLabel(label: string, keys: readonly string[]): string | null {
  const words = label.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((word) => word.replace(/^v(?=\d)/, ""));
  // The first run of numbers: "DeepSeek V4.1 Flash 1214" is version 4.1 of build 1214.
  const start = words.findIndex((word) => /^\d+$/.test(word));
  const after = words.slice(Math.max(start, 0));
  const end = after.findIndex((word) => !/^\d+$/.test(word));
  const labelVersion = start < 0 ? "" : after.slice(0, end < 0 ? undefined : end).join("-");
  const matches = keys.filter((key) => {
    const { line, version } = splitKey(key);
    return words.includes(lineWord(line)) && (!labelVersion || version.join("-") === labelVersion);
  });
  return matches.length === 1 ? matches[0] : null;
}

/** Off in the router means off for the staff too: cards, sends and `pick_model` never hand out such a profile. */
export const isUsable = (row: EffectiveProfileRow) =>
  row.rule.enabled && !row.providerBlocked && !row.providerDisabledInConfig;

export const isAtFloor = (row: EffectiveProfileRow) =>
  QUOTA_WINDOW_KINDS.some((kind) => {
    const left = row.remaining[kind];
    return left !== null && left <= row.thresholds[kind];
  });

/**
 * The profile an employee works with when the user picks them by hand; `rows` are theirs, in priority order.
 * Quota left comes first, then the chat's own provider (`stayOn`: no history handover).
 */
export function profileFor(rows: readonly EffectiveProfileRow[], stayOn: string | null): EffectiveProfileRow | null {
  const score = (row: EffectiveProfileRow) =>
    (isAtFloor(row) ? 0 : 2) + (row.profile.provider === stayOn ? 1 : 0);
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
