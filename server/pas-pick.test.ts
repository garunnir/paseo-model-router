import assert from "node:assert/strict";
import { test } from "node:test";
import { pasPickReviewer } from "./pas-pick.ts";
import { PROFILES } from "./routing/test-fixtures.ts";
import { testFolder } from "./test-folder.ts";

const home = testFolder();
/** Only the profiles named, each provider with all of its quota or none. */
const host = (ids: string[], spent: string[] = []) => ({
  config: { get: async () => ({ config: { agentProfiles: PROFILES.filter(({ id }) => ids.includes(id)).map((p) => (p.id === "agy_neon" ? { ...p, options: { auto_accept: true, other: 1 } } : p)) } }) },
  providers: { listUsage: async () => ({ providers: [...new Set(PROFILES.map(({ provider }) => provider))].map((providerId) => ({
    providerId, status: "available", windows: ["3p-5h", "3p-weekly", "gemini-5h", "gemini-weekly", "five_hour", "weekly"].map((id) => ({ id, label: id, remainingPct: spent.includes(providerId) ? 0 : 90 })),
  })) }) },
}) as never;

test("a reviewer is of another model family, reads only, and carries the reviewer label", async () => {
  assert.deepEqual(await pasPickReviewer(host(["direct_claude", "agy_carbon"]), home, "claude/claude-opus-5-5"), {
    launch: { provider: "antigravity/gemini-4-carbon", settings: { modeId: "plan", thinkingOptionId: "high" }, labels: { mr: "dev:reviewer" } },
    independent: true,
  });
  // The provider is another one, the family is not.
  const same = await pasPickReviewer(host(["direct_claude"]), home, "antigravity/claude-opus-5-5");
  assert.deepEqual([same?.launch.provider, same?.launch.settings.modeId, same?.independent], ["claude/claude-opus-5-5", "plan", false]);
});

test("without quota left in another family the pick is not independent, and without profiles there is none", async () => {
  assert.equal((await pasPickReviewer(host(["direct_claude", "agy_carbon"], ["antigravity"]), home, "claude/claude-opus-5-5"))?.independent, false);
  assert.equal(await pasPickReviewer(host([]), home, "claude/claude-opus-5-5"), null);
});

test("a reviewer is not told to accept by itself what it asks", async () => {
  const pick = await pasPickReviewer(host(["agy_neon"]), home, "claude/claude-opus-5-5");
  assert.deepEqual([pick?.launch.provider, pick?.launch.settings.features], ["antigravity/gemini-4-neon", { other: 1 }]);
});
