import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_ROUTER_SETTINGS, type NormalizedUsageProvider, type RouterProfile } from "../shared/types.ts";
import { applyThroughComposer, findStaff, profileFor, RosterSchema, staffCard, staffKey, staffKeyOfLabel, staffKeys } from "../shared/staff.ts";
import { buildEffectiveRows } from "./router.ts";
import { selectStaff, staffPrompt } from "./staff.ts";

const profile = (id: string, provider: string, model: string): RouterProfile => ({
  id, name: id, provider, model, modeId: null, thinkingOptionId: null,
});
const PROFILES = [
  profile("agy_opus", "antigravity", "claude-opus-5-5"),
  profile("opus", "claude", "claude-opus-5-6"),
  profile("sonnet", "claude", "claude-sonnet-5-6"),
  profile("fable", "claude", "claude-fable-5-2"),
  profile("oc_fable", "opencode", "anthropic/claude-fable-5-2"),
];
const settings = {
  ...DEFAULT_ROUTER_SETTINGS,
  unknownUsagePolicy: "allow" as const,
  blockedProviders: ["opencode"],
  entries: [
    { profileId: "agy_opus", enabled: true, roles: ["primary" as const] },
    { profileId: "opus", enabled: true, roles: ["primary" as const] },
    { profileId: "sonnet", enabled: true, roles: ["light" as const] },
    { profileId: "fable", enabled: false, roles: ["advisor" as const] },
    { profileId: "oc_fable", enabled: true, roles: ["primary" as const] },
  ],
};
const roster = RosterSchema.parse({ staff: { "claude-opus": { nickname: "칸나" } } });
const cards = staffKeys(roster, PROFILES.map((p) => p.model)).map((key) => staffCard(roster, key));
const picksOf = (key: string, role: "primary" | "light") =>
  selectStaff({ profiles: PROFILES, settings, usage: [], role, count: 5 }, key).picks.map((p) => p.profileId);

describe("staff", () => {
  it("one employee per model line, whatever the provider, version or variant", () => {
    for (const model of ["claude-opus-5-5", "claude-opus-5-6", "anthropic/claude-opus-5-5-fast"]) {
      assert.equal(staffKey(model), "claude-opus");
    }
    assert.equal(staffKey("google-ai-plan/gemini-4-neon"), "gemini-neon");
    assert.equal(staffKey("gpt-6.3-astra"), "gpt-astra");
    assert.equal(staffKey("claude-3-5-sonnet"), "claude-sonnet");
    assert.equal(staffKey("gpt-5"), "gpt");
    assert.equal(staffKey(null), null);
  });
  it("reads the employee from Paseo's model label", () => {
    const keys = ["claude-opus", "gpt-astra", "gemini-neon"];
    assert.equal(staffKeyOfLabel("Opus 5.6", keys), "claude-opus");
    assert.equal(staffKeyOfLabel("GPT-6.3-Astra", keys), "gpt-astra");
    assert.equal(staffKeyOfLabel("모델 선택", keys), null);
  });
  it("finds an employee by nickname or line name", () => {
    assert.deepEqual(cards.map((c) => c.key), ["claude-opus", "claude-sonnet", "claude-fable"]);
    assert.equal(findStaff(cards, " 칸나 ")?.key, "claude-opus");
    assert.equal(findStaff(cards, "Opus")?.key, "claude-opus");
    assert.equal(findStaff(cards, "claude fable")?.key, "claude-fable");
    assert.equal(findStaff(cards, "없는사람"), null);
  });
  it("a named employee does the work even in a role someone else usually takes", () => {
    assert.deepEqual(picksOf("claude-opus", "light"), ["agy_opus", "opus"]);
  });
  it("naming overrides the routing switch but not a blocked provider", () => {
    assert.deepEqual(picksOf("claude-fable", "primary"), ["fable"]);
  });
  it("an employee at the quota floor is reported, not used up and not replaced", () => {
    const usage = ["claude", "antigravity"].map((providerId) => ({
      providerId,
      status: "available" as const,
      fetchedAt: new Date().toISOString(),
      windows: ["weekly", "3p-weekly"].map((id) => ({ id, label: id, remainingPct: 1, usedPct: 99, resetsAt: null })),
    }));
    const decision = selectStaff({ profiles: PROFILES, settings, usage, role: "primary" }, "claude-opus");
    assert.deepEqual(decision.picks, []);
    assert.deepEqual(decision.skipped.map((s) => s.profileId), ["agy_opus", "opus"]);
    assert.match(decision.skipped[1].reason, /quota <= 3%/);
  });
  it("picking by hand: quota first, then the chat's provider, then the routing switch", () => {
    const usage = (provider: string, left: number): NormalizedUsageProvider => ({
      providerId: provider, status: "available", fetchedAt: new Date().toISOString(),
      windows: ["weekly", "3p-weekly"].map((id) => ({ id, label: id, remainingPct: left, usedPct: 100 - left, resetsAt: null })),
    });
    const pick = (key: string, stayOn: string | null, agy: number) =>
      profileFor(
        buildEffectiveRows(PROFILES, new Set(), [usage("claude", 50), usage("antigravity", agy)], settings)
          .filter((row) => staffKey(row.profile.model) === key),
        stayOn,
      )?.profile.id;
    assert.equal(pick("claude-opus", null, 50), "agy_opus");
    assert.equal(pick("claude-opus", "claude", 50), "opus");
    assert.equal(pick("claude-opus", "antigravity", 1), "opus");
    assert.equal(pick("claude-fable", null, 50), "fable");
  });
  it("applies a whole profile; a composer already on the provider is not asked to change it", async () => {
    const calls: string[] = [];
    const call = (name: string) => async (value: unknown) => void calls.push(`${name} ${JSON.stringify(value)}`);
    const composer = {
      agent: { provider: "claude" },
      setProvider: call("provider"), setModel: call("model"), setMode: call("mode"),
      setThinking: call("thinking"), setOptions: call("options"),
    };
    const full = { ...profile("p", "claude", "claude-opus-5-6"), modeId: "bypass", thinkingOptionId: "high", options: { fast: true } };
    await applyThroughComposer(composer, full, [full]);
    assert.deepEqual(calls.splice(0), ['model "claude-opus-5-6"', 'mode "bypass"', 'thinking "high"', 'options {"fast":true}']);
    const auto = { ...profile("a", "opencode", "gemini-4-carbon"), options: { auto_accept: true } };
    await applyThroughComposer(composer, profile("p", "opencode", "gemini-4-neon"), [full, auto]);
    assert.deepEqual(calls, ['provider "opencode"', 'model "gemini-4-neon"', 'options {"auto_accept":null}']);
  });
  it("the prompt lists nicknames only once there are some", () => {
    assert.equal(staffPrompt(RosterSchema.parse({})), null);
    assert.match(staffPrompt(roster) ?? "", /칸나 = Claude Opus/);
  });
});
