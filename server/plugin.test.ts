// The hooks as Paseo calls them, through a fake server context. No daemon, no real ~/.paseo: both are pointed at a folder of the test's own.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, describe, it, mock } from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULT_ROUTER_SETTINGS, ruleLists, type RouterSettings } from "../shared/policy.ts";

const home = mkdtempSync(path.join(tmpdir(), "model-router-test-"));
process.env.PASEO_HOME = home;
// The plugin reads its own texts from the folder it is installed from: here, this checkout.
writeFileSync(path.join(home, "config.json"), JSON.stringify({ plugins: { "model-router": { path: fileURLToPath(new URL("..", import.meta.url)) } } }));
process.env.PASEO_BIN = path.join(home, "no-paseo-here");
const { default: contribute } = await import("../index.server.ts");
after(() => rmSync(home, { recursive: true, force: true }));

const PROFILES = [
  { id: "opus", name: "Opus", provider: "claude", model: "claude-opus-5-6", modeId: "auto", thinkingOptionId: "high" },
  { id: "neon", name: "Neon", provider: "antigravity", model: "gemini-4-neon", modeId: "full-access", options: { fast: true } },
  { id: "astra", name: "Astra", provider: "codex", model: "gpt-6.3-astra", modeId: "full-access" },
];

const report = (providerId: string, windowId: string, remainingPct: number) => ({
  providerId, status: "available", fetchedAt: new Date().toISOString(), windows: [{ id: windowId, label: windowId, remainingPct }],
});

interface World {
  policy?: Partial<RouterSettings> | "unreadable";
  staff?: Record<string, { nickname: string }>;
  left?: { claude?: number; gemini?: number; codex?: number };
  agent?: Record<string, unknown>;
  /** Paseo does not answer for its config. */
  daemon?: "down";
}

let stop: (() => unknown) | undefined;
afterEach(() => {
  void stop?.();
  mock.restoreAll();
});

function start(world: World) {
  const errors = mock.method(console, "error", () => {}).mock;
  const hooks: Record<string, ((event: any, context: any) => Promise<any>)[]> = {};
  const handlers: Record<string, (input: any, context: any) => Promise<any>> = {};
  const notes: { title: string; key: string }[] = [];
  let revision = 1;
  const stored = (id: string) => {
    if (id === "roster") return { status: "ready", values: { staff: world.staff ?? {} }, revision: "1" };
    if (world.policy === "unreadable") return { status: "invalid", error: "broken" };
    const values = { ...DEFAULT_ROUTER_SETTINGS, blockedProviders: [], profileModelsOnly: false, ...world.policy };
    return { status: "ready", values, revision: String(revision) };
  };
  const told: Record<string, ((state: unknown) => void)[]> = {};
  let whileUsageIsRead: (() => void) | undefined;
  const paseo = {
    config: {
      get: async () => {
        if (world.daemon === "down") throw new Error("the daemon does not answer");
        return { config: { agentProfiles: PROFILES, providers: {} } };
      },
    },
    providers: {
      listAvailable: async () => ({ providers: [] }),
      listUsage: async () => {
        whileUsageIsRead?.();
        whileUsageIsRead = undefined;
        return {
          providers: [
            report("claude", "weekly", world.left?.claude ?? 80),
            report("antigravity", "gemini-weekly", world.left?.gemini ?? 80),
            report("codex", "weekly", world.left?.codex ?? 80),
          ],
        };
      },
    },
    agents: { ref: () => ({ refresh: async () => ({ agent: { status: "idle", model: "claude-opus-5-6", labels: {}, ...world.agent } }) }) },
  };
  stop = contribute({
    registerSettings: ({ id }: { id: string }) => ({
      read: async () => stored(id),
      subscribe: (listener: (state: unknown) => void) => ((told[id] ??= []).push(listener), () => {}),
    }),
    handle: (contract: { name: string }, handler: any) => void (handlers[contract.name] = handler),
    addHook: (name: string, hook: any) => {
      (hooks[name] ??= []).push(hook);
      return () => {};
    },
    notifications: { send: async (note: any) => void notes.push(note) },
  } as any);
  /** Runs a "before" hook chain: each hook gets what the one ahead of it returned. */
  const chain = async (name: string, request: any) => {
    for (const hook of hooks[name]) request = (await hook({ request }, { paseo })) ?? request;
    return request;
  };
  return {
    notes,
    errors: () => errors.calls.map((call) => call.arguments.join(" ")).filter((line) => !line.includes("picker model sync")),
    open: (request: object = {}) => chain("agent.open.before", { purpose: "interactive", reason: "create", provider: "claude", agentId: "a", tools: [], ...request }),
    create: (config: object, rest: object = {}) => chain("agent.create.before", { config: { provider: "claude", ...config }, ...rest }),
    turnEnds: async (agent: object = {}, outcome = "completed") => {
      const event = { agent: { id: "a", provider: "claude", workspaceId: "w", ...agent }, outcome: { kind: outcome } };
      for (const hook of hooks["agent.turn.after"]) await hook(event, { paseo });
    },
    call: (name: string, input: object) => handlers[name](input, { paseo }),
    /** The user saves the policy while the plugin next waits for the usage; Paseo tells the plugin within the save. */
    savesWhileUsageIsRead(policy: Partial<RouterSettings>) {
      whileUsageIsRead = () => {
        world.policy = { ...(world.policy as object), ...policy };
        revision += 1;
        for (const listener of told.policy) listener(stored("policy"));
      };
    },
    async pick(input: object) {
      const { tools } = await this.open();
      return tools[0].execute({ role: "primary", count: 1, ...input }, { paseo, agent: { id: "a", provider: "claude" } });
    },
  };
}

describe("session open", () => {
  /** The heading of each text, in order. */
  const told = (request: any) => (request.appendSystemPrompt ?? []).map((text: string) => text.split(/[:(.]/)[0].trim());
  it("the user's chat gets pick_model, the hint, the rules for its category and the nicknames", async () => {
    const plugin = start({ staff: { "claude-opus-5-6": { nickname: "칸나" } } });
    const request = await plugin.open();
    assert.deepEqual(request.tools.map((tool: any) => tool.name), ["pick_model"]);
    assert.deepEqual(told(request), ["Model Router is active", "Session category", "Paseo interactive-session rules", "Rules for handing out work", "Staff nicknames the user gave to models"]);
    assert.match(request.appendSystemPrompt[0], /Pass the `labels` it returns to `create_agent`/);
    assert.match(request.appendSystemPrompt[3], /Read-Only Auditor via `pick_model\([^)]*reviewOf: /);
    assert.match(request.appendSystemPrompt[4], /칸나 = Claude Opus 5\.6/);
    const art = await plugin.open({ metadata: { "model-router.category": "art" } });
    assert.deepEqual(told(art).slice(1, 4), ["Session category", "Paseo interactive-session rules", "Art work"]);
  });
  it("a session that answers to another agent gets the text of its category, not the rules for the user's chats", async () => {
    const plugin = start({});
    const parent = { "paseo.parent-agent-id": "p" };
    assert.deepEqual(told(await plugin.open({ labels: parent })), ["Model Router is active", "Session category", "- Engineering principles"]);
    assert.deepEqual(told(await plugin.open({ background: true })), ["Model Router is active", "Session category", "- Engineering principles"]);
    const tab = await plugin.open({ labels: { ...parent, "model-router.origin": "root", "model-router.category": "orche" } });
    assert.deepEqual(told(tab).slice(2), ["Paseo interactive-session rules", "Rules for handing out work"]);
  });
  it("a queue worker gets the engineering principles and no tool; a history open gets nothing", async () => {
    const plugin = start({});
    const worker = await plugin.open({ labels: { "sq.run": "1" }, appendSystemPrompt: ["the queue's own"] });
    assert.deepEqual(worker.tools, []);
    assert.deepEqual(told(worker), ["the queue's own", "- Engineering principles"]);
    const history = await plugin.open({ purpose: "history" });
    assert.deepEqual([history.tools, history.appendSystemPrompt], [[], undefined]);
  });
  it("the tool and the hint can be switched off", async () => {
    const request = await start({ policy: { injectAgentTool: false, injectSystemPromptHint: false } }).open();
    assert.deepEqual(request.tools, []);
    assert.equal(told(request)[0], "Session category");
  });
});

describe("pick_model", () => {
  it("answers with the pick as text and as data", async () => {
    const result = await start({}).pick({});
    assert.equal(result.isError, false);
    assert.match(result.text, /^1\. Opus \(claude\/claude-opus-5-6, mode=auto, thinking=high\)/);
    assert.equal(result.structuredContent.picks[0].profileId, "opus");
  });
  it("the models passed over are not in the answer, however low their quota", async () => {
    const result = await start({ left: { claude: 1 } }).pick({});
    assert.deepEqual(Object.keys(result.structuredContent), ["category", "role", "picks", "warnings", "labels"]);
    assert.doesNotMatch(JSON.stringify(result), /opus/i);
  });
  it("an answer holds the labels the new agent is to carry, as text too", async () => {
    const plugin = start({});
    const labels = async (input: object) => {
      const result = await plugin.pick(input);
      assert.ok(result.text.endsWith(JSON.stringify(result.structuredContent.labels)), result.text);
      return result.structuredContent.labels;
    };
    assert.deepEqual(await labels({ role: "advisor" }), { "model-router.category": "dev", "model-router.origin": "delegated" });
    assert.deepEqual(await labels({ category: "orche" }), { "model-router.category": "orche", "model-router.origin": "root" });
  });
  it("a category nobody has a role in is answered with nobody, and says where to set it", async () => {
    const result = await start({}).pick({ category: "art" });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.labels, undefined);
    assert.match(result.text, /No agent profile is switched on for 'art'.*Settings/);
  });
  it("keeps to a named employee, and says who there is when the name is unknown", async () => {
    const plugin = start({ staff: { "gemini-neon-4": { nickname: "네온" } } });
    assert.equal((await plugin.pick({ staff: "네온" })).structuredContent.picks[0].profileId, "neon");
    const unknown = await plugin.pick({ staff: "아무개" });
    assert.equal(unknown.isError, true);
    assert.match(unknown.text, /네온 \(Gemini Neon 4\)/);
  });
  // The only advisor for art is of the author's family; the caller is Claude.
  const art = { entries: ruleLists({ art: [{ profileId: "astra", enabled: true, roles: ["advisor"] }, { profileId: "opus", enabled: true, roles: ["primary"] }] }) };
  it("a review goes to another family than the model that made the work, named with or without its provider", async () => {
    const plugin = start({ policy: art });
    for (const reviewOf of ["codex/gpt-6.3-astra", "gpt-6.3-astra"]) {
      const result = await plugin.pick({ category: "art", role: "advisor", reviewOf });
      assert.match(result.text, /^1\. Opus .*outside art\/advisor$/m);
      assert.deepEqual(Object.keys(result.structuredContent), ["category", "role", "picks", "warnings", "labels"]);
      assert.deepEqual(result.structuredContent.picks.map((p: any) => [p.profileId, p.outsideRole]), [["opus", true]]);
      assert.deepEqual(result.structuredContent.warnings, []);
    }
  });
  it("a review by a named employee of the author's family is answered with the warning", async () => {
    const result = await start({ policy: art }).pick({ category: "art", role: "advisor", reviewOf: "codex/gpt-6.3-astra", staff: "Astra" });
    assert.equal(result.structuredContent.picks[0].profileId, "astra");
    assert.match(result.text, /Not an independent review: Astra .*restricted to a named employee/);
  });
  it("reviewOf with another role, empty, or of no readable family picks nobody and says why", async () => {
    const plugin = start({});
    for (const input of [{ role: "primary", reviewOf: "codex/gpt-6.3-astra" }, { role: "advisor", reviewOf: " " }, { role: "advisor", reviewOf: "Astra" }, { role: "advisor", reviewOf: "codex/" }, { role: "advisor", reviewOf: "/gpt-6.3-astra" }]) {
      const result = await plugin.pick(input);
      assert.equal(result.isError, true, JSON.stringify(input));
      assert.match(result.text, /`reviewOf` goes only with role 'advisor'.*provider\/model/);
      assert.equal(result.structuredContent, undefined);
    }
  });
  it("tells the agent to ask the user when the named employee is at the floor", async () => {
    const result = await start({ left: { gemini: 1 } }).pick({ staff: "Neon" });
    assert.equal(result.isError, true);
    assert.match(result.text, /not available: .*quota.*Ask the user/);
  });
  it("picks nobody while the policy cannot be read, and says so whatever the daemon answers", async () => {
    const result = await start({ policy: "unreadable", daemon: "down" }).pick({});
    assert.equal(result.isError, true);
    assert.match(result.text, /could not read its policy/);
    assert.equal(result.structuredContent, undefined);
  });
});

describe("agent creation", () => {
  it("refuses a blocked provider, except for internal and bypassing requests", async () => {
    const plugin = start({ policy: { blockedProviders: ["Codex"] } });
    await assert.rejects(plugin.create({ provider: "codex" }), /is blocked/);
    assert.equal((await plugin.create({ provider: "codex", internal: true })).config.provider, "codex");
    assert.equal((await plugin.create({ provider: "codex" }, { metadata: { "model-router.bypass": true } })).config.provider, "codex");
  });
  it("leaves a model at its floor alone unless automatic fallback is on", async () => {
    const request = await start({ left: { claude: 1 } }).create({ model: "claude-opus-5-6" });
    assert.equal(request.config.model, "claude-opus-5-6");
    assert.deepEqual(request.metadata, { "model-router.createdModel": "claude-opus-5-6" });
  });
  it("automatic fallback replaces the whole profile and records from where and why", async () => {
    const request = await start({ policy: { createGuardMode: "auto-fallback" }, left: { claude: 1 } }).create({
      model: "claude-opus-5-6", modeId: "auto", thinkingOptionId: "high", providerOptions: { mine: 1 }, featureValues: { x: 1 }, title: "kept",
    });
    assert.deepEqual(request.config, {
      provider: "antigravity", model: "gemini-4-neon", modeId: "full-access", thinkingOptionId: undefined, providerOptions: { fast: true }, title: "kept",
    });
    assert.deepEqual(request.metadata, {
      "model-router.reroutedFrom": "claude/claude-opus-5-6",
      "model-router.rerouteReason": "weekly quota <= 3%",
      "model-router.createdModel": "gemini-4-neon",
    });
  });
  it("automatic fallback stays in the category the user picked for the chat", async () => {
    const lists = ruleLists({ art: [{ profileId: "astra", enabled: true, roles: ["primary"] }] });
    const plugin = start({ policy: { createGuardMode: "auto-fallback", entries: lists }, left: { claude: 1 } });
    const createdFor = async (metadata: object) => (await plugin.create({ model: "claude-opus-5-6" }, { metadata })).config.provider;
    assert.equal(await createdFor({}), "antigravity");
    assert.equal(await createdFor({ "model-router.category": "art" }), "codex");
  });
  it("the tool diet applies to the request the guard let through", async () => {
    const request = await start({}).create({ model: "claude-opus-5-6" }, { env: { MODEL_ROUTER_DISALLOWED_TOOLS: "Agent" } });
    assert.deepEqual(request.config.providerOptions.disallowedTools, ["Agent"]);
  });
});

describe("after a turn", () => {
  const allOut = { claude: 1, gemini: 1, codex: 1 };
  it("a chat with quota left stays", async () => {
    const plugin = start({});
    await plugin.turnEnds();
    assert.deepEqual([plugin.notes, plugin.errors()], [[], []]);
  });
  it("a category whose list does not hold the chat's model moves nothing by itself", async () => {
    const lists = ruleLists({ art: [{ profileId: "astra", enabled: true, roles: ["primary"] }] });
    const plugin = start({ policy: { entries: lists }, agent: { metadata: { "model-router.category": "art" } } });
    await plugin.turnEnds();
    assert.deepEqual([plugin.notes, plugin.errors()], [[], []]);
  });
  it("a chat at its floor is moved (here the move fails: there is no daemon)", async () => {
    const plugin = start({ left: { claude: 1 } });
    await plugin.turnEnds();
    assert.match(plugin.errors().join(), /mid-session move failed/);
    // The failure releases the chat: the next turn tries again.
    await plugin.turnEnds();
    assert.equal(plugin.errors().length, 2);
  });
  it("says once that nobody can take over", async () => {
    const world: World = { left: { ...allOut } };
    const plugin = start(world);
    await plugin.turnEnds();
    await plugin.turnEnds();
    assert.deepEqual(plugin.notes.map((note) => note.key), ["handover-none-a"]);
    world.left = {};
    await plugin.turnEnds();
    world.left = allOut;
    await plugin.turnEnds();
    assert.equal(plugin.notes.length, 2);
  });
  it("a tab an agent made for the user counts as the user's chat", async () => {
    const labels = { "paseo.parent-agent-id": "p", "model-router.origin": "root" };
    const plugin = start({ left: { ...allOut }, agent: { labels } });
    await plugin.turnEnds({ parentAgentId: "p" });
    assert.deepEqual(plugin.notes.map((note) => note.key), ["handover-none-a"]);
  });
  it("never touches these", async () => {
    const quiet = async (world: World, agent?: object, outcome?: string) => {
      const plugin = start({ left: allOut, ...world });
      await plugin.turnEnds(agent, outcome);
      assert.deepEqual([plugin.notes, plugin.errors()], [[], []]);
      void stop?.();
      mock.restoreAll();
    };
    await quiet({}, {}, "canceled");
    await quiet({}, { background: true });
    await quiet({ agent: { labels: { "paseo.parent-agent-id": "p" } } }, { parentAgentId: "p" });
    await quiet({ agent: { labels: { "paseo.parent-agent-id": "p", "model-router.origin": "delegated" } } }, { parentAgentId: "p" });
    await quiet({ agent: { labels: { "model-router.origin": "delegated" } } });
    await quiet({}, { workspaceId: null });
    await quiet({ agent: { labels: { "sq.run": "1" } } });
    await quiet({ agent: { status: "running" } });
    await quiet({ agent: { archivedAt: "2026-12-22" } });
    await quiet({ policy: { midSessionSwitch: "off" } });
    await quiet({ policy: "unreadable" });
  });
});

describe("screens", () => {
  it("a chat at work keeps its category, and the user is told why", async () => {
    const plugin = start({ agent: { status: "running", pendingPermissions: [] } });
    const answer = await plugin.call("category.set", { agentId: "a", category: "art" });
    assert.equal(answer.status, "refused");
    assert.match(answer.reason, /작업 중/);
  });
  it("the preview lists every profile and answers for each category and role", async () => {
    const preview = await start({}).call("router.preview", {});
    assert.deepEqual(preview.effectiveRows.map((row: any) => row.profile.id), ["opus", "neon", "astra"]);
    assert.deepEqual(Object.keys(preview.decisions), ["dev", "art", "writing", "orche"]);
    assert.deepEqual(Object.keys(preview.decisions.art), ["primary", "light", "advisor"]);
    assert.deepEqual(preview.rows.dev.map((row: any) => row.verdict), ["ok", "ok", "ok"]);
    assert.deepEqual(preview.rows.art.map((row: any) => row.verdict), ["off", "off", "off"]);
    assert.equal(preview.poolRemaining.claude.weekly, 80);
    // Which saved policy it was computed from: the screen cannot tell from when it asked.
    assert.equal(preview.policyRevision, "1");
  });
  it("a send to a profile switched off is refused before the daemon is asked", async () => {
    const plugin = start({ policy: { entries: ruleLists({ dev: [{ profileId: "neon", enabled: false, roles: ["primary"] }] }) } });
    await assert.rejects(plugin.call("staff.send", { agentId: "a", profileId: "neon", text: "x", messageId: "m" }), /쓸 수 없습니다/);
  });
  it("one verdict per profile, whatever else is true of it", async () => {
    const plugin = start({
      policy: { blockedProviders: ["codex"], entries: ruleLists({ dev: [{ profileId: "astra", enabled: false, roles: ["primary"] }, { profileId: "neon", enabled: false, roles: ["primary"] }] }) },
      left: { claude: 1, gemini: 1, codex: 1 },
    });
    const { effectiveRows, decisions } = await plugin.call("router.preview", {});
    const verdicts = Object.fromEntries(effectiveRows.map((row: any) => [row.profile.id, row.verdict]));
    assert.deepEqual(verdicts, { astra: "provider-blocked", neon: "off", opus: "at-floor" });
    assert.deepEqual(decisions.dev.primary.picks.map((p: any) => [p.profileId, p.emergencyFallback]), [["opus", true]]);
  });
});

describe("a policy saved while the usage is read counts: what is done goes by the policy as saved then", () => {
  const off = (profileId: string) => ({ entries: ruleLists({ dev: [{ profileId, enabled: false, roles: ["primary"] }] }) });
  it("pick_model does not answer with a profile switched off meanwhile", async () => {
    const plugin = start({});
    plugin.savesWhileUsageIsRead(off("opus"));
    assert.equal((await plugin.pick({})).structuredContent.picks[0].profileId, "neon");
  });
  it("automatic fallback does not go to a profile switched off meanwhile", async () => {
    const plugin = start({ policy: { createGuardMode: "auto-fallback" }, left: { claude: 1 } });
    plugin.savesWhileUsageIsRead(off("neon"));
    assert.equal((await plugin.create({ model: "claude-opus-5-6" })).config.provider, "codex");
  });
  it("a provider blocked meanwhile is refused", async () => {
    const plugin = start({ policy: { createGuardMode: "auto-fallback" }, left: { claude: 1 } });
    plugin.savesWhileUsageIsRead({ blockedProviders: ["claude"] });
    await assert.rejects(plugin.create({ model: "claude-opus-5-6" }), /is blocked/);
  });
  it("a send to a profile switched off meanwhile is refused", async () => {
    const plugin = start({});
    plugin.savesWhileUsageIsRead(off("neon"));
    await assert.rejects(plugin.call("staff.send", { agentId: "a", profileId: "neon", text: "x", messageId: "m" }), /쓸 수 없습니다/);
  });
});

describe("while the policy cannot be read, nothing acts on the defaults", () => {
  it("the screens get an error instead of profiles that look switched on", async () => {
    await assert.rejects(start({ policy: "unreadable" }).call("router.preview", {}), /읽지 못했습니다/);
  });
  it("a send to an employee is refused, for that reason whatever the daemon answers", async () => {
    const send = start({ policy: "unreadable", daemon: "down" }).call("staff.send", { agentId: "a", profileId: "opus", text: "x", messageId: "m" });
    await assert.rejects(send, /읽지 못해/);
  });
  it("an agent is created as asked, Codex too, and the log says it was not checked", async () => {
    const plugin = start({ policy: "unreadable" });
    assert.equal((await plugin.create({ provider: "codex", model: "gpt-6.3-astra" })).config.provider, "codex");
    assert.match(plugin.errors().join(), /created unchecked/);
  });
});
