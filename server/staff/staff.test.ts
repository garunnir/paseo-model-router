import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { profileFor } from "../../shared/verdict.ts";
import { DEFAULT_ROUTER_SETTINGS } from "../../shared/policy.ts";
import type { RouterProfile } from "../../shared/route.ts";
import { applyThroughComposer } from "../../shared/staff/apply-profile.ts";
import { findStaff, staffKeyOfLabel } from "../../shared/staff/find-staff.ts";
import { RosterSchema } from "../../shared/staff/roster.ts";
import { staffCard, staffKeys } from "../../shared/staff/staff-card.ts";
import { staffKey } from "../../shared/staff/staff-key.ts";
import type { NormalizedUsageProvider } from "../../shared/usage.ts";
import { evaluateAllCategories, rowsForAnyWork } from "../routing/profile-rows.ts";
import { listsOf } from "../routing/test-fixtures.ts";
import { selectStaff } from "./select-staff.ts";
import { staffPrompt } from "./staff-prompt.ts";

const profile = (id: string, provider: string, model: string): RouterProfile => ({
  id, name: id, provider, model, modeId: null, thinkingOptionId: null,
});
const PROFILES = [
  profile("agy_opus", "antigravity", "claude-opus-5-5"),
  profile("opus55", "claude", "claude-opus-5-5"),
  profile("opus", "claude", "claude-opus-5-6"),
  profile("sonnet", "claude", "claude-sonnet-5-6"),
  profile("fable", "claude", "claude-fable-5-2"),
  profile("oc_fable", "opencode", "anthropic/claude-fable-5-2"),
];
const settings = {
  ...DEFAULT_ROUTER_SETTINGS,
  unknownUsagePolicy: "allow" as const,
  blockedProviders: ["opencode"],
  entries: listsOf({
    agy_opus: { dev: ["primary"] }, opus55: { dev: ["primary"] }, opus: { dev: ["primary"] }, sonnet: { dev: ["light"] },
    fable: {}, oc_fable: { dev: ["primary"] },
  }),
};
const roster = RosterSchema.parse({ staff: { "claude-opus-5-6": { nickname: "칸나" } } });
const cards = staffKeys(roster, PROFILES.map((p) => p.model)).map((key) => staffCard(roster, key));
const picksOf = (key: string, role: "primary" | "light") =>
  selectStaff({ profiles: PROFILES, settings, usage: [], role, count: 5 }, key).picks.map((p) => p.profileId);

describe("staff", () => {
  it("one employee per model version, whatever the provider or variant", () => {
    for (const model of ["claude-opus-5-5", "anthropic/claude-opus-5-5-fast"]) {
      assert.equal(staffKey(model), "claude-opus-5-5");
    }
    assert.equal(staffKey("claude-opus-5-6"), "claude-opus-5-6");
    assert.equal(staffKey("google-ai-plan/gemini-4-neon"), "gemini-neon-4");
    assert.equal(staffKey("gpt-6.3-astra"), "gpt-astra-6-3");
    assert.equal(staffKey("claude-3-5-sonnet-20241022"), "claude-sonnet-3-5");
    assert.equal(staffKey("gpt-5"), "gpt-5");
    assert.equal(staffKey("opencode/deepseek-v4.1-flash-free"), "deepseek-flash-4-1");
    assert.equal(staffKey("claude-opus-4-8[1m]"), "claude-opus-4-8");
    assert.equal(staffKey(null), null);
    assert.equal(staffCard(roster, "claude-opus-5-5").name, "Opus 5.5");
    assert.equal(staffCard(roster, "gpt-astra-6-3").modelLabel, "GPT Astra 6.3");
  });
  it("reads the employee from Paseo's model label", () => {
    const keys = ["claude-opus-5-5", "claude-opus-5-6", "gpt-astra-6-3", "gemini-neon-4", "deepseek-flash-4-1"];
    assert.equal(staffKeyOfLabel("DeepSeek V4.1 Flash 1214 Free", keys), "deepseek-flash-4-1");
    assert.equal(staffKeyOfLabel("Opus 5.6", keys), "claude-opus-5-6");
    assert.equal(staffKeyOfLabel("Claude Opus 5.5", keys), "claude-opus-5-5");
    assert.equal(staffKeyOfLabel("GPT-6.3-Astra", keys), "gpt-astra-6-3");
    assert.equal(staffKeyOfLabel("Gemini Neon", keys), "gemini-neon-4");
    assert.equal(staffKeyOfLabel("Opus 5.4", keys), null);
    assert.equal(staffKeyOfLabel("모델 선택", keys), null);
  });
  it("finds an employee by nickname, full name or line", () => {
    assert.deepEqual(cards.map((c) => c.key), ["claude-opus-5-5", "claude-opus-5-6", "claude-sonnet-5-6", "claude-fable-5-2"]);
    assert.equal(findStaff(cards, " 칸나 ")?.key, "claude-opus-5-6");
    assert.equal(findStaff(cards, "Opus 5.5")?.key, "claude-opus-5-5");
    assert.equal(findStaff(cards, "Opus")?.key, "claude-opus-5-6");
    assert.equal(findStaff(cards, "claude fable")?.key, "claude-fable-5-2");
    assert.equal(findStaff(cards, "없는사람"), null);
  });
  it("a named employee does the work even in a role someone else usually takes", () => {
    assert.deepEqual(picksOf("claude-opus-5-5", "light"), ["agy_opus", "opus55"]);
  });
  it("naming someone overrides neither the routing switch nor a blocked provider", () => {
    assert.deepEqual(picksOf("claude-fable-5-2", "primary"), []);
  });
  it("naming wins over the category, except for an employee who only has the user's chat", () => {
    const chatOnly = { ...settings, entries: listsOf({ opus: { orche: ["primary"] } }) };
    const decision = selectStaff({ profiles: PROFILES, settings: chatOnly, usage: [], role: "primary" }, "claude-opus-5-6");
    assert.deepEqual(decision.picks, []);
    assert.match(decision.skipped[0].reason, /not for dev work \(only orche\)/);
    const planning = selectStaff({ profiles: PROFILES, settings: chatOnly, usage: [], category: "orche" }, "claude-opus-5-6");
    assert.deepEqual(planning.picks.map((p) => p.profileId), ["opus"]);
    const art = selectStaff({ profiles: PROFILES, settings, usage: [], category: "art" }, "claude-opus-5-6");
    assert.deepEqual(art.picks.map((p) => [p.profileId, p.outsideRole]), [["opus", true]]);
  });
  it("an employee at the quota floor is reported, not used up and not replaced", () => {
    const usage = ["claude", "antigravity"].map((providerId) => ({
      providerId,
      status: "available" as const,
      fetchedAt: new Date().toISOString(),
      windows: ["weekly", "3p-weekly"].map((id) => ({ id, label: id, remainingPct: 1, usedPct: 99, resetsAt: null })),
    }));
    const decision = selectStaff({ profiles: PROFILES, settings, usage, role: "primary" }, "claude-opus-5-5");
    assert.deepEqual(decision.picks, []);
    assert.deepEqual(decision.skipped.map((s) => s.profileId), ["agy_opus", "opus55"]);
    assert.match(decision.skipped[1].reason, /quota <= 3%/);
  });
  it("picking by hand: quota first, then the chat's provider, never a switched-off profile", () => {
    const usage = (provider: string, left: number): NormalizedUsageProvider => ({
      providerId: provider, status: "available", fetchedAt: new Date().toISOString(),
      windows: ["weekly", "3p-weekly"].map((id) => ({ id, label: id, remainingPct: left, usedPct: 100 - left, resetsAt: null })),
    });
    const pick = (key: string, stayOn: string | null, agy: number, claude = 50, off: string[] = [], inArt: string[] = []) =>
      profileFor(
        rowsForAnyWork(evaluateAllCategories(PROFILES, new Set(), [usage("claude", claude), usage("antigravity", agy)], {
          ...settings,
          entries: {
            ...settings.entries,
            dev: settings.entries.dev.map((entry) => (off.includes(entry.profileId) ? { ...entry, enabled: false } : entry)),
            art: settings.entries.art.map((entry) => ({ ...entry, enabled: inArt.includes(entry.profileId) })),
          },
        }))
          .filter((row) => staffKey(row.profile.model) === key),
        stayOn,
      )?.profile.id;
    assert.equal(pick("claude-opus-5-5", null, 50), "agy_opus");
    assert.equal(pick("claude-opus-5-5", "claude", 50), "opus55");
    assert.equal(pick("claude-opus-5-5", "antigravity", 1), "opus55");
    assert.equal(pick("claude-opus-5-5", "antigravity", 50, 50, ["agy_opus"]), "opus55");
    assert.equal(pick("claude-opus-5-5", null, 50, 1, ["agy_opus"]), "opus55");
    assert.equal(pick("claude-fable-5-2", null, 50), undefined);
    // On in one category is enough.
    assert.equal(pick("claude-fable-5-2", null, 50, 50, [], ["fable"]), "fable");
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
  it("the prompt speaks of nicknames only once there are some, and leaves the list to `pick_model`", () => {
    assert.equal(staffPrompt(RosterSchema.parse({})), null);
    assert.match(staffPrompt(roster) ?? "", /^Staff nicknames the user gave to models: `pick_model` knows them\./);
    assert.doesNotMatch(staffPrompt(roster) ?? "", /칸나/);
  });
});
