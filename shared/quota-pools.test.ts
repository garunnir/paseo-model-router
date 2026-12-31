import assert from "node:assert/strict";
import test from "node:test";
import { isOpenCodeGoModel, listQuotaPools, quotaPoolKey } from "./quota-pools.ts";

test("isOpenCodeGoModel matches only opencode-go/* slugs", () => {
  assert.equal(isOpenCodeGoModel("opencode-go/deepseek-v4.1-flash-fast"), true);
  assert.equal(isOpenCodeGoModel("OPENCODE-GO/grok-4.7"), true);
  assert.equal(isOpenCodeGoModel("  opencode-go/glm-5.4 "), true);
  for (const model of [
    "opencode/deepseek-v4.1-flash-free",
    "google-ai-plan/gemini-4-neon",
    "anthropic/claude-opus-5-6",
    "opencode-go",
    "deepseek-v4.1-flash-fast",
    "",
    null,
    undefined,
  ]) {
    assert.equal(isOpenCodeGoModel(model), false, String(model));
  }
});

test("quotaPoolKey maps only opencode + opencode-go/* to opencode-go without mixing other providers or pay-as-you-go", () => {
  assert.equal(quotaPoolKey("opencode", "opencode-go/deepseek-v4.1-flash-fast"), "opencode-go");
  assert.equal(quotaPoolKey("OpenCode", "opencode-go/grok-4.7"), "opencode-go");
  assert.equal(quotaPoolKey("opencode", "opencode/deepseek-v4.1-flash-free"), "opencode");
  assert.equal(quotaPoolKey("opencode", "google-ai-plan/gemini-4-neon"), "opencode");
  assert.equal(quotaPoolKey("opencode", "anthropic/claude-opus-5-6"), "opencode");
  assert.equal(quotaPoolKey("opencode", null), "opencode");
  assert.equal(quotaPoolKey("claude", "opencode-go/deepseek-v4.1-flash-fast"), "claude");
  assert.equal(quotaPoolKey("antigravity", "gemini-4-neon"), "antigravity:gemini");
  assert.equal(quotaPoolKey("antigravity", "claude-opus-5-5"), "antigravity:3p");
});

test("listQuotaPools lists opencode-go under provider opencode alongside opencode without duplicates", () => {
  const pools = listQuotaPools(["antigravity", "claude", "codex", "opencode"], { "opencode-go": { weekly: 10 } });
  const goPools = pools.filter((p) => p.key === "opencode-go");
  const ocPools = pools.filter((p) => p.key === "opencode");
  assert.deepEqual(goPools, [{ key: "opencode-go", provider: "opencode", label: "OpenCode Go" }]);
  assert.deepEqual(ocPools, [{ key: "opencode", provider: "opencode", label: "opencode" }]);

  // Even when opencode is absent from knownProviders, a configured opencode-go pool still maps to provider opencode.
  const configuredOnly = listQuotaPools(["claude"], { "opencode-go": { weekly: 5 } });
  assert.deepEqual(
    configuredOnly.find((p) => p.key === "opencode-go"),
    { key: "opencode-go", provider: "opencode", label: "OpenCode Go" },
  );
});
