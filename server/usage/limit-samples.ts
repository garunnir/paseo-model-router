// What the providers say when they refuse a turn, and what is to be made of it. paseo-pas is tested against the same samples.

export interface LimitSample {
  message: string;
  code?: string;
  /** spent = the quota is used up; busy = refused for a moment only; other = no limit at all. */
  kind: "spent" | "busy" | "other";
  /** The span the message names until there is quota again. */
  resetMs?: number;
}

const SECOND = 1_000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

export const LIMIT_SAMPLES: readonly LimitSample[] = [
  { kind: "spent", message: "You've hit your 5-hour limit · resets 3:50am (Asia/Seoul)" },
  { kind: "spent", message: "You've hit your weekly limit · resets Dec 13, 2pm (Asia/Seoul)" },
  { kind: "spent", message: "You've hit your usage limit. Try again in 2 hours and 5 minutes.", resetMs: 2 * HOUR + 5 * MINUTE },
  { kind: "spent", message: "You've hit your usage limit. Try again in 3 days 4 hours.", resetMs: 3 * DAY + 4 * HOUR },
  { kind: "spent", message: "You've hit your usage limit. Try again in 30 seconds.", resetMs: 30 * SECOND },
  { kind: "spent", message: "Quota reached. Resets in 1d2h30m", resetMs: DAY + 2 * HOUR + 30 * MINUTE },
  { kind: "spent", message: "Quota reached. Resets in 45s", resetMs: 45 * SECOND },
  { kind: "spent", message: "RESOURCE_EXHAUSTED: Individual quota reached. Resets in 2h5m10s.", resetMs: 2 * HOUR + 5 * MINUTE + 10 * SECOND },
  { kind: "spent", message: "Quota reached. Resets in 1d 2h 5m", resetMs: DAY + 2 * HOUR + 5 * MINUTE },
  { kind: "spent", message: "The turn failed", code: "usageLimitExceeded" },
  { kind: "spent", message: "Please try again in 20s", code: "insufficient_quota", resetMs: 20 * SECOND },
  // Nothing says how long it lasts.
  { kind: "spent", message: "Too Many Requests", code: "429" },
  { kind: "busy", message: "API Error: Request rejected (429) · cell is at capacity" },
  { kind: "busy", message: "429 prefill_cap_refused" },
  { kind: "busy", message: 'API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your account\'s rate limit. Please try again later."}}' },
  { kind: "busy", message: "API Error: Server is temporarily limiting requests (not your usage limit) · Rate limited" },
  { kind: "busy", message: "Rate limit reached for gpt-6 on tokens per min (TPM): Limit 30000, Used 29000. Please try again in 1.2s.", code: "rate_limit_exceeded", resetMs: 1_200 },
  { kind: "busy", message: "429 Too Many Requests: retry after 15 seconds", resetMs: 15 * SECOND },
  { kind: "busy", message: "429 Too Many Requests: server is too busy" },
  { kind: "busy", message: "429 You've hit your rate limit. Try again in 15 seconds", resetMs: 15 * SECOND },
  { kind: "busy", message: "You've reached your requests per minute limit." },
  { kind: "busy", message: "429 Too Many Requests: we are experiencing high demand, try again in a few seconds" },
  { kind: "busy", message: "RESOURCE_EXHAUSTED: Quota exceeded for quota metric 'Generate Content API requests per minute'" },
  { kind: "busy", message: "429 Too Many Requests. Rate limit resets in 15s", resetMs: 15 * SECOND },
  { kind: "busy", message: "429 Too Many Requests. Rate limit resets in 1m30s", resetMs: 90 * SECOND },
  // The pace counts on either side of the word for the limit.
  { kind: "busy", message: "429 Requests per minute quota exceeded. Try again in 15 seconds", resetMs: 15 * SECOND },
  { kind: "busy", message: "429 Quota exceeded: 10 requests per second" },
  { kind: "busy", message: "You've reached your request limit per minute." },
  { kind: "busy", message: "Rate limit exceeded: 60 requests/min" },
  { kind: "spent", message: "Quota exceeded for requests per day and requests per minute. Please retry in 15s", resetMs: 15 * SECOND },
  { kind: "spent", message: "Requests per minute: 0 left. Please try again in 20s", code: "insufficient_quota", resetMs: 20 * SECOND },
  { kind: "spent", message: "429 Too Many Requests: retry after 7200 seconds", resetMs: 2 * HOUR },
  { kind: "spent", message: "You've hit your usage limit. We are experiencing high demand. Try again in 15 seconds.", resetMs: 15 * SECOND },
  { kind: "spent", message: "You've hit your rate limit. Try again in 2 hours.", resetMs: 2 * HOUR },
  { kind: "other", message: "API Error: 529 Overloaded" },
  { kind: "other", message: "SyntaxError: Unexpected token at line 429" },
  { kind: "other", message: "ENOSPC: disk quota exceeded" },
  { kind: "other", message: "Context limit reached · /compact or /clear to continue" },
];
