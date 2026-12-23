import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { INTERACTIVE_PROMPT } from "./interactive-prompt.ts";

describe("the interactive rules", () => {
  it("the moved paragraphs are all present", () => {
    for (const head of ["- Customizations:", "- Orchestrator-level rules", "- Model and provider selection", "- Scheduling", "- Role separation", "- Premise-Breaker on refactoring/optimization loops", "- Knowledge-gap issues", "- Post-plan wrap-up", "- Fresh-session handover"]) {
      assert.ok(INTERACTIVE_PROMPT.includes(head), head);
    }
  });
});
