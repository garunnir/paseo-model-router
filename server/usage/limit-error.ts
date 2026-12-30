// Whether a turn failed because its provider has no quota left for it. What the usage says can be minutes old, or nothing.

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

/** The provider's own words, across Claude, Codex, Antigravity and OpenCode. */
export const isLimitError = ({ message, code = "" }: { message: string; code?: string }): boolean =>
  LIMITS.some((limit) => limit.test(code) || limit.test(message));
