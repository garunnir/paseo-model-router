// From what someone wrote to the employee they mean.

import type { StaffCard } from "./staff-card.ts";
import { lineWord, splitKey } from "./staff-key.ts";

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
