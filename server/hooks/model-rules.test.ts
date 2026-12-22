import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CREATED_MODEL_KEY, openingModel, readModelRules, rulesFileName } from "./model-rules.ts";

const RULES = new URL("../../rules/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const created = { [CREATED_MODEL_KEY]: "claude-opus-5-6" };

describe("model rules", () => {
  it("a new session uses the model chosen at creation", () => {
    assert.equal(openingModel({ provider: "claude", reason: "create", metadata: created }, null), "claude-opus-5-6");
    assert.equal(openingModel({ provider: "claude", reason: "create", metadata: {} }, null), null);
  });
  it("a reopened session uses its current model, not the one it was created with", () => {
    const stored = { provider: "claude", model: "claude-sonnet-5-6" };
    assert.equal(openingModel({ provider: "claude", reason: "resume", metadata: created }, stored), "claude-sonnet-5-6");
    assert.equal(openingModel({ provider: "claude", reason: "refresh", metadata: created }, stored), "claude-sonnet-5-6");
  });
  it("a provider switch and an import have no known model", () => {
    const stored = { provider: "claude", model: "claude-opus-5-6" };
    assert.equal(openingModel({ provider: "codex", reason: "create", metadata: created }, stored), null);
    assert.equal(openingModel({ provider: "claude", reason: "import", metadata: {} }, null), null);
  });
  it("one document per model across providers, and nothing outside the folder", () => {
    assert.equal(rulesFileName("anthropic/claude-opus-5-6"), "claude-opus-5-6.md");
    assert.equal(rulesFileName("../.."), null);
  });
  it("only Opus 5.6 gets the Opus 5.6 document", async () => {
    assert.match((await readModelRules("claude-opus-5-6", RULES)) ?? "", /agree on the goal/);
    for (const other of ["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-6", "gpt-6.3-astra", null]) {
      assert.equal(await readModelRules(other, RULES), null);
    }
  });
});
