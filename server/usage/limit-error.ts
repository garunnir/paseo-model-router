// Whether a turn failed because its provider has no quota left for it, and for how long. What the usage says can be minutes old, or nothing.
// paseo-pas keeps the same lists (`server/limits.ts`): change both. `limit-samples.ts` = what they have to answer.

const LIMITS = [
  /usage.?limit|rate.?limit|too many requests|resource.?exhausted/i,
  /(?<!disk )quota/i,
  /(?:hit|reached) your .{0,20}limit/i,
  // Named ones only: a context or a turn limit is no quota.
  /(?:hour|daily|weekly|monthly|session|spend(?:ing)?|opus|sonnet|fable) limit (?:has been )?reached/i,
  /out of credits|insufficient (?:credits|balance)|credit balance is too low/i,
  // The status, not any 429: an error can name a line of a file.
  /(?:^|\b(?:status(?: code)?|http|error|code)[\s:=(]*)429\b/i,
];

// A provider that is busy for a moment, though it says 429 or "rate limit" too. A bare 429 is not among them: nobody knows then.
const BUSY = [
  /prefill_cap_refused|at capacity|(?:too|currently|temporarily) busy|busy right now|(?:high|heavy) (?:demand|load|traffic)|temporarily (?:limiting requests|rate.?limited)|not your usage limit/i,
  /would exceed your (?:account|organization)(?:'s)? rate limit/i,
  /(?:try again|retry|resets?) (?:in|after) (?:\d+(?:\.\d+)? ?ms\b|a (?:moment|minute|few (?:seconds|moments)))/i,
];
// So soon only a limit on the pace is over, unless the message calls it a quota.
const SHORT_MS = 5 * 60_000;
// A limit on the pace, not on the amount. Beside a limit by the day it says nothing: both may be refused at once.
const PACE = [/(?:per[ _-]?|(?:requests|tokens) ?\/ ?)(?:minute|min\b|second|sec\b)/i, /\b[RT]PM\b/];
const PER_DAY = /per[ _-]?day/i;
// Words of an amount that is used up, wherever they stand, unless the same text names a pace.
const AMOUNT = [
  /(?<!not your )usage.?limit|(?<!disk )quota/i,
  /(?:hit|reached) your (?!.{0,20}(?:rate|minute|second)).{0,20}limit/i,
];
// Spent, whatever else the message says.
const SPENT = [
  /insufficient.?quota/i,
  /(?:hour|daily|weekly|monthly|session|spend(?:ing)?|opus|sonnet|fable) limit/i,
  /out of credits|insufficient (?:credits|balance)|credit balance is too low/i,
];

interface TurnError { message: string; code?: string }
const matches = (words: readonly RegExp[], text: string) => words.some((word) => word.test(text));
const says = (words: readonly RegExp[], { message, code = "" }: TurnError) => matches(words, code) || matches(words, message);
const namesPace = (text: string) => matches(PACE, text) && !PER_DAY.test(text);
const isSpent = (text: string) => matches(SPENT, text) || (matches(AMOUNT, text) && !namesPace(text));

/** The provider refused the turn for a moment only: its quota is not spent. */
export function isBusyError(error: TurnError): boolean {
  const { message, code = "" } = error;
  if (isSpent(message) || isSpent(code)) return false;
  return says(BUSY, error) || namesPace(message) || namesPace(code) || (resetSpanMs(message) ?? Infinity) <= SHORT_MS;
}

/** The provider's own words, across Claude, Codex, Antigravity and OpenCode. */
export const isLimitError = (error: TurnError): boolean => says(LIMITS, error) && !isBusyError(error);

const UNIT_MS = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1_000 };
const SPAN = /(?:try again|retry|resets?) (?:in|after)\s+((?:\d+(?:\.\d+)?\s*(?:d(?:ays?)?|h(?:(?:ou)?rs?)?|m(?:in(?:ute)?s?)?|s(?:ec(?:ond)?s?)?)(?![a-z])[\s,]*(?:and\s+)?)+)/i;

/** How long until there is quota again, where the message says it as a span ("Resets in 1d2h30m", "try again in 45 seconds"); null = it does not. */
export function resetSpanMs(message: string): number | null {
  const parts = SPAN.exec(message)?.[1].matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/gi) ?? [];
  const ms = [...parts].reduce((sum, [, count, unit]) => sum + Number(count) * UNIT_MS[unit.toLowerCase() as keyof typeof UNIT_MS], 0);
  return ms > 0 ? Math.round(ms) : null;
}
