// How an employee is shown.

import type { Roster } from "./roster.ts";
import { splitKey, staffKey } from "./staff-key.ts";

/** By model line. Drafts taken from the notes of the Paseo agent profiles, not measured. The user edits them on the roster screen. */
const DEFAULT_SPECIALTY: Readonly<Record<string, string>> = {
  "claude-opus": "주 구현",
  "claude-fable": "어려운 문제 분석",
  "claude-sonnet": "가벼운 작업",
  "gemini-neon": "구현 대체",
  "gemini-carbon": "검토",
};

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
  restingPortrait: string | null;
  busyPortrait: string | null;
  urgentPortrait: string | null;
  inactivePortrait: string | null;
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
    restingPortrait: member?.restingPortrait ?? null,
    busyPortrait: member?.busyPortrait ?? null,
    urgentPortrait: member?.urgentPortrait ?? null,
    inactivePortrait: member?.inactivePortrait ?? null,
  };
}

/** Whether the name `key` goes by is also what another employee goes by: the nickname, or the model's name without one. */
export function nameTaken(roster: Roster, models: readonly (string | null)[], key: string): boolean {
  const name = staffCard(roster, key).name.toLowerCase();
  return staffKeys(roster, models).some((other) => other !== key && staffCard(roster, other).name.toLowerCase() === name);
}

/** Every employee: the agent profiles' models in their order, then those the user described that no profile runs any more. */
export function staffKeys(roster: Roster, models: readonly (string | null)[]): string[] {
  const keys = models.map(staffKey).filter((key): key is string => key !== null);
  const described = Object.entries(roster.staff)
    .filter(([, member]) => member.nickname || member.portrait || member.restingPortrait || member.busyPortrait || member.urgentPortrait || member.inactivePortrait || member.specialty)
    .map(([key]) => key);
  return [...new Set([...keys, ...described])];
}
