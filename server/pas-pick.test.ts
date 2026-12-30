import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { DEFAULT_ROUTER_SETTINGS, ROUTER_SETTINGS_VERSION } from "../shared/policy.ts";
import { pasPickFallback, pasPickReviewer } from "./pas-pick.ts";
import { PROFILES } from "./routing/test-fixtures.ts";
import { testFolder } from "./test-folder.ts";

const home = testFolder();
/** Where Codex is not blocked, as it is until the user says so. */
const open = testFolder();
mkdirSync(path.join(open, "plugin-settings", "model-router"), { recursive: true });
writeFileSync(path.join(open, "plugin-settings", "model-router", "policy.json"), JSON.stringify({ version: ROUTER_SETTINGS_VERSION, values: { ...DEFAULT_ROUTER_SETTINGS, blockedProviders: [] } }));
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

test("work whose provider refused it goes to another pool, with its own labels, and never back to one that refused it", async () => {
  const labels = { mr: "dev:delegated", extra: "1" };
  const all = ["agy_claude", "direct_claude", "agy_carbon", "codex_luna"];
  const next = (spent: string[], ids = all, empty: string[] = []) => pasPickFallback(host(ids, empty), open, { labels, spent });
  const spent = ["claude/claude-opus-5-5"];
  const seen: string[] = [];
  for (let pick = await next(spent); pick; pick = await next(spent)) {
    assert.deepEqual(pick.labels, labels);
    seen.push(pick.provider);
    spent.push(pick.provider);
  }
  // Antigravity has two pools, so one model of each; then nobody is left, though the usage says that all have quota.
  assert.deepEqual([...seen].sort(), ["antigravity/claude-opus-5-5", "antigravity/gemini-4-carbon", "codex/gpt-6-luna"]);
  // At the floor is no quota either.
  assert.equal(await next(["claude/claude-opus-5-5"], ["direct_claude", "codex_luna"], ["codex"]), null);
});

test("work that only reads stays so, and a review stays with another family than the maker's", async () => {
  const pick = (ids: string[], mr: string, reviewOf?: string) => pasPickFallback(host(ids), open, { labels: { mr }, spent: ["opencode/x"], reviewOf });
  assert.deepEqual([(await pick(["direct_claude"], "dev:reader"))?.settings.modeId, (await pick(["direct_claude"], "dev:delegated"))?.settings.modeId], ["plan", "bypassPermissions"]);
  // Codex has no mode that only reads.
  assert.equal(await pick(["codex_luna"], "dev:reader"), null);
  assert.equal(await pick(["direct_claude"], "dev:reviewer", "antigravity/claude-opus-5-5"), null);
  assert.equal((await pick(["direct_claude", "agy_carbon"], "dev:reviewer", "claude/claude-opus-5-5"))?.provider, "antigravity/gemini-4-carbon");
});
