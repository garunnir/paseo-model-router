// What the guard does with a model nobody may work with. Its other cases, with the whole plugin around it: `plugin.test.ts`.

import assert from "node:assert/strict";
import { NOBODY_URGENT } from "../routing/test-fixtures.ts";
import { describe, it, type TestContext } from "node:test";
import { DEFAULT_ROUTER_SETTINGS, type Category, type RouterSettings, ruleLists } from "../../shared/policy.ts";
import { addCreateGuard } from "./create-guard.ts";

const PROFILES = [
  { id: "opus", name: "Opus", provider: "claude", model: "claude-opus-5-6", modeId: "auto" },
  { id: "carbon", name: "Carbon", provider: "antigravity", model: "gemini-4-carbon", modeId: "full-access" },
  { id: "neon", name: "Neon", provider: "antigravity", model: "gemini-4-neon", modeId: "full-access" },
  { id: "oc", name: "Neon (OpenCode)", provider: "opencode", model: "google-ai-plan/gemini-4-neon", modeId: "build" },
];
const usage = (providerId: string, id: string, remainingPct: number) => ({
  providerId, status: "available", fetchedAt: new Date().toISOString(), windows: [{ id, label: id, remainingPct }],
});
/** Only these are on, in the categories named. */
const on = (switches: Partial<Record<string, Category[]>>) => ({
  entries: ruleLists(Object.fromEntries((["dev", "art", "writing", "orche"] as const).map((category) => [
    category, PROFILES.map(({ id }) => ({ profileId: id, enabled: switches[id]?.includes(category) ?? false, roles: ["primary" as const] })),
  ]))),
});

function start(policy: Partial<RouterSettings>, { disabled = [], claudeLeft = 80 }: { disabled?: string[]; claudeLeft?: number } = {}) {
  let hook: any;
  let saved: RouterSettings | null = { ...DEFAULT_ROUTER_SETTINGS, blockedProviders: [], createGuardMode: "block-only", ...policy };
  const during: { config?: () => void; usage?: () => void } = {};
  let usageReads = 0;
  addCreateGuard({ addHook: (_: string, added: any) => ((hook = added), () => {}) } as any, { read: async () => saved } as any, NOBODY_URGENT);
  const paseo = {
    config: { get: async () => (during.config?.(), { config: { agentProfiles: PROFILES, providers: Object.fromEntries(disabled.map((id) => [id, { enabled: false }])) } }) },
    providers: {
      listAvailable: async () => null,
      listUsage: async () => ((usageReads += 1), during.usage?.(), { providers: [usage("claude", "weekly", claudeLeft), usage("antigravity", "gemini-weekly", 80)] }),
    },
  };
  return {
    during,
    usageReads: () => usageReads,
    saves: (change: Partial<RouterSettings> | null) => void (saved = change && { ...saved!, ...change }),
    /** Null = created as asked. */
    async create(provider: string, model?: string, metadata?: object) {
      const made = await hook({ request: { config: { provider, model }, metadata } }, { paseo });
      return made ? { to: `${made.config.provider}/${made.config.model}`, why: made.metadata["model-router.rerouteReason"], from: made.metadata["model-router.reroutedFrom"] } : null;
    },
  };
}
const quiet = (t: TestContext) => t.mock.method(console, "error", () => {}).mock;

describe("creating an agent on a model nobody may work with", () => {
  it("replaces one that is off in every category, whatever the guard's mode, and records from where and why", async () => {
    for (const createGuardMode of ["block-only", "auto-fallback"] as const) {
      const guard = start({ ...on({ opus: ["dev"], neon: ["dev"] }), createGuardMode });
      assert.deepEqual(await guard.create("opencode", "google-ai-plan/gemini-4-neon"), {
        to: "antigravity/gemini-4-neon", from: "opencode/google-ai-plan/gemini-4-neon", why: "switched off in Model Router",
      });
    }
  });
  it("leaves one alone that is on in another category, or that no profile runs, without waiting for the usage", async () => {
    const guard = start(on({ opus: ["dev"], neon: ["art"] }));
    assert.equal(await guard.create("antigravity", "gemini-4-neon", { "model-router.category": "dev" }), null);
    assert.equal(await guard.create("antigravity", "gemini-9-unlisted"), null);
    assert.equal(await guard.create("antigravity"), null);
    assert.equal(await guard.create("claude", "claude-opus-5-6"), null);
    assert.equal(guard.usageReads(), 0);
  });
  it("replaces a model of a provider disabled in Paseo, one no profile runs too", async () => {
    const guard = start(on({ opus: ["dev"], neon: ["dev"], oc: ["dev"] }), { disabled: ["opencode"] });
    assert.deepEqual([(await guard.create("opencode", "google-ai-plan/gemini-4-neon"))?.to, (await guard.create("opencode", "x/unlisted"))?.to], ["antigravity/gemini-4-neon", "claude/claude-opus-5-6"]);
  });
  it("a blocked provider is refused, never replaced, also when its profile is off", async () => {
    for (const createGuardMode of ["block-only", "auto-fallback"] as const) {
      const guard = start({ ...on({ opus: ["dev"] }), createGuardMode, blockedProviders: ["OpenCode"] }, { disabled: ["opencode"] });
      await assert.rejects(guard.create("opencode", "google-ai-plan/gemini-4-neon"), /is blocked/);
    }
  });
  it("a floor still replaces nothing under block-only", async () => {
    const guard = start(on({ opus: ["dev"], neon: ["dev"] }), { claudeLeft: 1 });
    assert.equal(await guard.create("claude", "claude-opus-5-6"), null);
    guard.saves({ createGuardMode: "auto-fallback" });
    assert.equal((await guard.create("claude", "claude-opus-5-6"))?.why, "weekly quota <= 3%");
  });
  it("goes by the policy as saved during either wait", async (t) => {
    const errors = quiet(t);
    const bothOn = on({ opus: ["dev"], neon: ["dev"] });
    // Switched off while Paseo's config is read, and switched on again while the usage is.
    const off = start(bothOn);
    off.during.config = () => off.saves(on({ opus: ["dev"] }));
    assert.equal((await off.create("antigravity", "gemini-4-neon"))?.to, "claude/claude-opus-5-6");
    const back = start(on({ opus: ["dev"] }));
    back.during.usage = () => back.saves(bothOn);
    assert.equal(await back.create("antigravity", "gemini-4-neon"), null);
    // On again but at its floor, which replaces nothing under block-only.
    const atFloor = start(on({ neon: ["dev"] }), { claudeLeft: 1 });
    atFloor.during.usage = () => atFloor.saves(bothOn);
    assert.equal(await atFloor.create("claude", "claude-opus-5-6"), null);
    const blocked = start(on({ opus: ["dev"] }));
    blocked.during.usage = () => blocked.saves({ blockedProviders: ["antigravity"] });
    await assert.rejects(blocked.create("antigravity", "gemini-4-neon"), /is blocked/);
    assert.equal(errors.calls.length, 0);
    const gone = start(on({ opus: ["dev"] }));
    gone.during.usage = () => gone.saves(null);
    assert.equal(await gone.create("antigravity", "gemini-4-neon"), null);
    assert.match(String(errors.calls[0].arguments[0]), /created unchecked/);
  });
  it("Paseo's config not answering stops no new agent, but a blocked provider stays refused", async (t) => {
    const errors = quiet(t);
    const guard = start(on({ opus: ["dev"] }));
    guard.during.config = () => {
      throw new Error("the daemon does not answer");
    };
    assert.equal(await guard.create("antigravity", "gemini-4-neon"), null);
    assert.match(String(errors.calls[0].arguments[0]), /created as asked/);
    guard.during.config = () => {
      guard.saves({ blockedProviders: ["antigravity"] });
      throw new Error("the daemon does not answer");
    };
    await assert.rejects(guard.create("antigravity", "gemini-4-neon"), /is blocked/);
  });
  it("is created as asked when nobody can take over, and the log says so", async (t) => {
    const errors = quiet(t);
    assert.equal(await start(on({})).create("antigravity", "gemini-4-neon"), null);
    assert.match(String(errors.calls[0].arguments[0]), /nobody can take over/);
  });
});
