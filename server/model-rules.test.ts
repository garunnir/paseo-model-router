import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CREATED_MODEL_KEY, modelRules, modelsWithRules, openingModel, rulesFileName } from "./model-rules.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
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
    const [part] = await modelRules("anthropic/claude-opus-5-6", ROOT);
    assert.match(part.text, /agree on the goal/);
    assert.deepEqual(part.when, { model: "claude-opus-5-6" });
    for (const other of ["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-6", "gpt-6.3-astra", "../.."]) {
      assert.deepEqual(await modelRules(other, ROOT), []);
    }
    assert.ok((await modelsWithRules(ROOT)).includes("claude-opus-5-6"));
    assert.deepEqual(await modelsWithRules(path.join(ROOT, "no-such-folder")), []);
  });
  it("a document that cannot be read is logged and left out", async (t) => {
    const errors = t.mock.method(console, "error", () => {}).mock;
    const dir = mkdtempSync(path.join(tmpdir(), "model-rules-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(path.join(dir, "rules", "claude-opus-5-6.md"), { recursive: true });
    assert.deepEqual(await modelRules("claude-opus-5-6", dir), []);
    assert.match(String(errors.calls[0].arguments[0]), /model rules skipped/);
  });
});
