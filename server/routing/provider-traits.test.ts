import assert from "node:assert/strict";
import test from "node:test";
import { modelFamily, readOnlyModeForProvider } from "./provider-traits.ts";

test("modelFamily separates underlying families across nested opencode-go and other slugs", () => {
  const cases: [string, string | null, string][] = [
    ["opencode", "opencode-go/deepseek-v4.1-flash-fast", "deepseek"],
    ["opencode", "opencode-go/deepseek-v4-pro", "deepseek"],
    ["opencode", "opencode/deepseek-v4.1-flash-free", "deepseek"],
    ["opencode", "opencode-go/grok-4.7", "grok"],
    ["opencode", "opencode-go/glm-5.3", "glm"],
    ["opencode", "opencode-go/glm-5.4", "glm"],
    ["opencode", "opencode-go/kimi-k3.1-pro", "kimi"],
    ["opencode", "opencode-go/qwen3.8-max", "qwen"],
    ["opencode", "opencode-go/qwen4-max", "qwen"],
    ["opencode", "opencode-go/minimax-m4", "minimax"],
    ["opencode", "opencode-go/step-5", "step"],
    ["opencode", "opencode-go/mimo-v2.6-pro", "mimo"],
    ["opencode", "opencode-go/claude-haiku-5-5", "claude"],
    ["opencode", "anthropic/claude-opus-5-6", "claude"],
    ["opencode", "opencode-go/gemini-4-argon", "gemini"],
    ["opencode", "google-ai-plan/gemini-4-neon", "gemini"],
    ["opencode", "opencode-go/gpt-6-luna", "openai"],
    ["claude", "claude-opus-5-6", "claude"],
    ["claude", null, "claude"],
    ["codex", "gpt-6.3-astra", "openai"],
    ["codex", null, "openai"],
    ["antigravity", "gemini-4-neon", "gemini"],
    ["antigravity", "claude-opus-5-5", "claude"],
    // Bare model slugs (for parseAuthor / reviewOf without provider prefix)
    ["", "deepseek-v4.1-flash-fast", "deepseek"],
    ["", "opencode-go/grok-4.7", "grok"],
    ["", "glm-5.4", "glm"],
    ["", "kimi-k3", "kimi"],
    ["", "qwen4-max", "qwen"],
    ["", "minimax-m4", "minimax"],
    ["", "step-5", "step"],
  ];
  for (const [provider, model, expected] of cases) {
    assert.equal(modelFamily(provider, model), expected, `${provider}/${model}`);
  }
});

test("modelFamily avoids substring false positives and falls back safely for unknown slugs", () => {
  // Bare unknown names stay empty so parseAuthor rejects nicknames like "Astra".
  assert.equal(modelFamily("", "Astra"), "");
  assert.equal(modelFamily("", "unknown-model"), "");

  // Boundary check: "stepwise" is not the Step family.
  assert.notEqual(modelFamily("opencode", "opencode-go/stepwise-1"), "step");
  assert.equal(modelFamily("opencode", "opencode-go/stepwise-1"), "opencode:stepwise");

  // Unknown OpenCode slugs stay distinct across different models while variants of one model group together.
  assert.equal(modelFamily("opencode", "opencode-go/longcat-2.5"), "opencode:longcat");
  assert.equal(modelFamily("opencode", "opencode-go/muse-ember-1.1"), "opencode:muse");
  assert.equal(modelFamily("opencode", "opencode-go/hy4"), "opencode:hy");
  assert.equal(modelFamily("opencode", "opencode-go/hy4-flash"), "opencode:hy");
  assert.equal(modelFamily("opencode", "vendor/model"), "opencode");
  assert.equal(modelFamily("opencode", null), "opencode");
  assert.equal(modelFamily("custom", "unknown-1"), "custom");
});

test("readOnlyModeForProvider does not falsely treat OpenCode plan mode as shell-read-only", () => {
  // Empirically verified on OpenCode v2.6.6: `plan` blocks write/edit tools outside ~/.opencode/plan/*
  // but executes mutating shell commands without prompting even when auto_accept is off.
  assert.equal(readOnlyModeForProvider("opencode", "build", false), "build");
  assert.equal(readOnlyModeForProvider("opencode", "build", true), "build");
  assert.equal(readOnlyModeForProvider("opencode", "plan", false), "plan");
});
