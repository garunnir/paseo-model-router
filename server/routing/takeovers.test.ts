import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ROUTER_SETTINGS } from "../../shared/policy.ts";
import { type RouterProfile, takeoverOf, takerOf } from "../../shared/route.ts";
import { listTakeovers } from "./takeovers.ts";
import { listsOf, makeCliUsage, NOW, PROFILES, type RolesByCategory } from "./test-fixtures.ts";

const usage = makeCliUsage({ agy3p5h: 90, agy3pWk: 90, agyGem5h: 90, agyGemWk: 90, claude5h: 90, claudeWk: 90 });
const ON: RolesByCategory = { dev: ["primary"], orche: ["primary"] };
/** Who takes over in `orche`, as a screen asks: by provider and model. */
const asked = (on: Record<string, RolesByCategory>, { profiles = PROFILES, disabled = [], blocked = [] }: { profiles?: RouterProfile[]; disabled?: string[]; blocked?: string[] } = {}) => {
  const takeovers = listTakeovers({
    profiles, disabledProviders: new Set(disabled), usage, nowMs: NOW,
    settings: { ...DEFAULT_ROUTER_SETTINGS, blockedProviders: blocked, unknownUsagePolicy: "allow", entries: listsOf(Object.fromEntries(PROFILES.map(({ id }) => [id, on[id] ?? {}]))) },
  });
  return (provider: string, model: string | null, category: "orche" | "art" = "orche") => {
    const takeover = takeoverOf(takeovers, { provider, model });
    return takeover && [takeover.cause, takerOf(takeover, category, model)];
  };
};

test("a model switched off is taken over in the category of the chat, one still on somewhere is not", () => {
  const who = asked({ agy_carbon: ON, agy_claude: { art: ["primary"] } });
  assert.deepEqual(who("antigravity", "gemini-4-neon"), ["off", "agy_carbon"]);
  assert.deepEqual(who("Antigravity", "gemini-4-neon", "art"), ["off", "agy_claude"]);
  assert.equal(who("antigravity", "claude-opus-5-5"), null);
  assert.equal(who("antigravity", "gemini-9-unlisted"), null);
});

test("a provider that is disabled or blocked is left from any model, also one whose profile was deleted, for the same employee first", () => {
  const withoutOpenCode = PROFILES.filter(({ provider }) => provider !== "opencode");
  for (const [how, cause] of [[{ disabled: ["opencode"] }, "provider-disabled"], [{ blocked: ["OpenCode"] }, "provider-blocked"]] as [{ disabled?: string[]; blocked?: string[] }, string][]) {
    for (const profiles of [PROFILES, withoutOpenCode]) {
      const who = asked({ agy_claude: ON, agy_neon: ON, opencode_neon: ON }, { profiles, ...how });
      assert.deepEqual(who("opencode", "google-ai-plan/gemini-4-neon"), [cause, "agy_neon"]);
      assert.deepEqual(who("opencode", "vendor/never-heard-of-1"), [cause, "agy_claude"]);
      // Named like something every object has: still nobody's employee.
      assert.deepEqual(who("opencode", "vendor/constructor"), [cause, "agy_claude"]);
      assert.deepEqual(who("opencode", null), [cause, "agy_claude"]);
      assert.equal(who("antigravity", "gemini-4-neon"), null);
    }
  }
});

test("nobody left to take over is said as such", () => {
  assert.deepEqual(asked({})("antigravity", "gemini-4-neon"), ["off", null]);
});
