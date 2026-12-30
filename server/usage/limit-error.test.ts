import assert from "node:assert/strict";
import { it } from "node:test";
import { isLimitError } from "./limit-error.ts";

it("tells a spent quota from every other failure of a turn", () => {
  for (const message of [
    "You've hit your limit · resets 3pm",
    "You've hit your session limit · resets 1:20am",
    "Claude AI usage limit reached|1798600000",
    "5-hour limit reached ∙ resets 3pm",
    "You've hit your usage limit. Try again at 1:24 PM.",
    "You exceeded your current quota, please check your plan and billing details.",
    "RESOURCE_EXHAUSTED: Individual quota reached. Resets in 2h 5m",
    'API Error: 429 {"type":"error","error":{"type":"rate_limit_error"}}',
    "Request failed with status code 429",
    "Too Many Requests",
    "Your credit balance is too low to access the Anthropic API",
  ])
    assert.equal(isLimitError({ message }), true, message);
  for (const code of ["usageLimitExceeded", "rate_limit_exceeded", "insufficient_quota", "resource_exhausted", "429"])
    assert.equal(isLimitError({ message: "The turn failed", code }), true, code);
  for (const message of [
    "SyntaxError: Unexpected token at line 429",
    "read ECONNRESET",
    "Context limit reached · /compact or /clear to continue",
    "Maximum turn limit reached",
    "ENOSPC: disk quota exceeded",
    "Tool call failed: file not found",
    "API Error: 529 Overloaded",
    "Process exited with code 1",
  ])
    assert.equal(isLimitError({ message }), false, message);
});
