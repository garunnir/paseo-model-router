import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { INTERACTIVE_PROMPT, openAudience } from "./interactive-prompt.ts";

describe("openAudience", () => {
  it("history opens and queue workers get nothing", () => {
    assert.equal(openAudience({ purpose: "history" }), "none");
    assert.equal(openAudience({ purpose: "interactive", labels: { "sq.run": "20261215-1533" } }), "none");
  });
  it("background helpers get pick_model only, foreground sessions get the rules", () => {
    assert.equal(openAudience({ purpose: "interactive", background: true, labels: {} }), "helper");
    assert.equal(openAudience({ purpose: "interactive", background: false, labels: {} }), "interactive");
  });
  it("the moved paragraphs are all present", () => {
    for (const head of ["- Customizations:", "- Orchestrator-level rules", "- Where to record a rule or issue", "- Model and provider selection", "- Role separation", "- Premise-Breaker on refactoring/optimization loops", "- Knowledge-gap issues", "- Post-plan wrap-up", "- Fresh-session handover"]) {
      assert.ok(INTERACTIVE_PROMPT.includes(head), head);
    }
  });
});
