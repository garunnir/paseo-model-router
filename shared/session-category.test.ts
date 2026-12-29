import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CATEGORIES, type Category } from "./policy.ts";
import { atRest, AUDIENCE_LABEL, type Audience, canBeHeld, delegationLabels, hasBrokenLabel, labeledReadOnly, type SessionFacts, sessionAudience, sessionCategory, sessionOf, sessionWork } from "./session-category.ts";

const parent = { "paseo.parent-agent-id": "p" };
const queue = { "sq.run": "20261223-2111" };
const origin = (value: string) => ({ "model-router.origin": value });
const readOnly = { "model-router.readOnly": "true" };
const category = (value: string) => ({ "model-router.category": value });

describe("who a session answers to, and its category when nobody said one", () => {
  const cases: [string, SessionFacts, string, string][] = [
    ["a chat the user opened", {}, "root", "orche"],
    ["the report of a queue run", { labels: { "sq.report": "20261223-1917" } }, "root", "orche"],
    ["a subagent", { labels: parent }, "delegated", "dev"],
    ["a new tab for the user, made by an agent", { labels: { ...parent, ...origin("root") } }, "root", "orche"],
    ["a detached worker", { labels: origin("delegated") }, "delegated", "dev"],
    ["a detached reviewer", { labels: { ...origin("delegated"), ...readOnly } }, "reviewer", "dev"],
    ["a subagent that only reads", { labels: { ...parent, ...readOnly } }, "reviewer", "dev"],
    ["the user's own chat is never a reviewer", { labels: { ...parent, ...origin("root"), ...readOnly } }, "root", "orche"],
    ["nor is a queue worker", { labels: { ...queue, ...readOnly } }, "queue", "dev"],
    ["an origin nobody knows counts as not given", { labels: { ...parent, ...origin("boss") } }, "delegated", "dev"],
    ["a background helper", { background: true }, "helper", "dev"],
    ["a background helper stays one, whatever its labels say", { background: true, labels: origin("root") }, "helper", "dev"],
    ["a queue worker", { labels: queue }, "queue", "dev"],
    ["a queue worker stays one, whatever its labels say", { labels: { ...queue, ...origin("root") } }, "queue", "dev"],
    ["one Paseo runs for itself: the open request says it is in no workspace", { workspaceId: null }, "none", "orche"],
    ["a record that does not say its workspace", { workspaceId: undefined }, "root", "orche"],
    ["a queue worker without a workspace is still one", { workspaceId: null, labels: queue }, "queue", "dev"],
    ["a history open", { purpose: "history", labels: queue }, "none", "orche"],
  ];
  for (const [name, session, audience, expected] of cases) {
    it(name, () => assert.deepEqual([sessionAudience(session), sessionCategory(session)], [audience, expected]));
  }
});

// The same rows are in the other plugin that reads these labels: `shared/session-category.test.ts` of paseo-model-router and
// `Tools/paseo-session-queue/server/session-parts.test.ts` of Project_Pictureless. Change both.
const PARENT_ONLY = { "paseo.parent-agent-id": "p" };
const OLD_READER = { "model-router.category": "art", "model-router.origin": "delegated", "model-router.readOnly": "true", "model-router.reader": "true" };
const LABEL_CASES: [name: string, facts: { labels: Record<string, string>; metadata?: Record<string, unknown>; background?: boolean; workspaceId?: null }, audience: string, category: string][] = [
  ...["dev", "art", "writing", "orche"].flatMap((category) =>
    ["root", "delegated", "reviewer", "reader"].map((kind): [string, { labels: Record<string, string> }, string, string] => [`mr ${category}:${kind}`, { labels: { mr: `${category}:${kind}` } }, kind, category]),
  ),
  ["mr beats the parent", { labels: { ...PARENT_ONLY, mr: "orche:root" } }, "root", "orche"],
  ["mr is taken whole: older labels add no reading", { labels: { ...OLD_READER, mr: "dev:delegated" } }, "delegated", "dev"],
  ["nor take it away", { labels: { "model-router.origin": "root", "model-router.readOnly": "false", mr: "dev:reader" } }, "reader", "dev"],
  ["the user's choice beats the category of mr, not its kind", { labels: { mr: "dev:reader" }, metadata: { "model-router.category": "art" } }, "reader", "art"],
  ["an unknown choice leaves mr", { labels: { mr: "writing:delegated" }, metadata: { "model-router.category": "music" } }, "delegated", "writing"],
  ["a queue session stays one", { labels: { "sq.run": "r", mr: "dev:reader" } }, "queue", "dev"],
  ["a background helper stays one", { background: true, labels: { mr: "art:reader" } }, "helper", "art"],
  ["one Paseo runs for itself stays one", { workspaceId: null, labels: { mr: "dev:reader" } }, "none", "dev"],
  ...["", "dev", "dev:", ":reader", "Dev:reader", "dev:Reader", "dev:reader ", " dev:reader", "dev:boss", "music:reader", "dev:reader:x", "dev:reader:", "dev/reader", "none", "dev:queue", "dev:constructor"].flatMap((mr): [string, { labels: Record<string, string> }, string, string][] => [
    [`broken mr "${mr}" leaves the older labels`, { labels: { ...OLD_READER, mr } }, "reader", "art"],
    [`broken mr "${mr}" leaves the default`, { labels: { ...PARENT_ONLY, mr } }, "delegated", "dev"],
  ]),
];

describe("the label mr", () => {
  for (const [name, facts, audience, expected] of LABEL_CASES) {
    it(name, () => assert.deepEqual([sessionAudience(facts), sessionCategory(facts)], [audience, expected]));
  }
  it("only a reviewer or a reader by it is labeled read-only, whatever older labels say", () => {
    const read = (mr: string) => labeledReadOnly({ labels: { ...readOnly, mr } });
    assert.deepEqual(["dev:reviewer", "dev:reader", "dev:delegated", "orche:root", "dev:boss"].map(read), [true, true, false, false, true]);
  });
  it("one that is no text counts as absent", () => {
    for (const mr of [null, 7, {}, ["dev:reader"]]) {
      const facts = { labels: { ...OLD_READER, mr } } as unknown as SessionFacts;
      assert.deepEqual([sessionAudience(facts), sessionCategory(facts)], ["reader", "art"]);
    }
  });
  it("one that says nothing is told from none", () => {
    const labels: Record<string, string>[] = [{ mr: "dev" }, { mr: "" }, { mr: "dev:reader" }, {}];
    assert.deepEqual(labels.map((one) => hasBrokenLabel({ labels: one })), [true, true, false, false]);
  });
});

it("the work a label names: the new key before the old, also when it is empty", () => {
  const old = { "model-router.work": "old" };
  assert.deepEqual([{ ...old, mr_work: "new" }, { ...old, mr_work: "" }, old, {}].map((labels: Record<string, string>) => sessionWork({ labels })), ["new", "", "old", undefined]);
});

describe("a category somebody said", () => {
  it("the user's choice wins over the creator's label, and that over the default", () => {
    assert.equal(sessionCategory({ labels: { ...parent, ...category("art") } }), "art");
    assert.equal(sessionCategory({ labels: { ...parent, ...category("art") }, metadata: category("writing") }), "writing");
    assert.equal(sessionCategory({ metadata: category("dev") }), "dev");
  });
  it("one nobody knows counts as not said", () => {
    assert.equal(sessionCategory({ labels: category("music"), metadata: { "model-router.category": 3 } }), "orche");
    assert.equal(sessionCategory({ labels: category("art"), metadata: { "model-router.category": null } }), "art");
  });
});

it("the composer lets the category be changed only at rest: a heartbeat is rest, work a reopening would end is not", () => {
  const cases: [Parameters<typeof atRest>[0], boolean][] = [
    // As the daemon says it, and as the app gives it to a screen: there `count` leaves the heartbeats out already.
    [{ status: "idle", backgroundWork: { count: 1, runningCount: 0 } }, true],
    [{ status: "idle", backgroundWork: { count: 0 } }, true],
    [{ status: "closed" }, true],
    [{ status: "idle", backgroundWork: { count: 2, runningCount: 1 } }, false],
    [{ status: "idle", backgroundWork: { count: 1 } }, false],
    [{ status: "running", backgroundWork: { count: 0 } }, false],
    [{ status: "initializing" }, false],
  ];
  for (const [agent, expected] of cases) assert.equal(atRest(agent), expected, JSON.stringify(agent));
});

it("a pick's labels make the session what the pick was for", () => {
  const made = (of: [Category, string, boolean]) => {
    const session = { labels: { ...parent, ...delegationLabels(...of) } };
    return [sessionAudience(session), sessionCategory(session)];
  };
  assert.deepEqual(made(["orche", "primary", false]), ["root", "orche"]);
  assert.deepEqual(made(["orche", "advisor", false]), ["delegated", "orche"]);
  assert.deepEqual(made(["art", "primary", false]), ["delegated", "art"]);
  assert.deepEqual(made(["orche", "advisor", true]), ["reviewer", "orche"]);
  assert.deepEqual(made(["dev", "reader", true]), ["reader", "dev"]);
  assert.deepEqual(made(["dev", "advisor", true]), ["reviewer", "dev"]);
  // The user talks in it, so it stays a chat like the others.
  assert.deepEqual(made(["orche", "primary", true]), ["root", "orche"]);
});

it("a page can hold every kind of session but the queue's, whatever else its labels say", () => {
  const free = (Object.keys(AUDIENCE_LABEL) as Audience[]).filter((audience) => !canBeHeld(sessionOf(audience, "orche")));
  assert.deepEqual(free, ["queue"]);
  assert.equal(canBeHeld({ labels: { ...queue, ...origin("root"), ...category("orche") } }), false);
});

it("the plainest session of a kind is of that kind", () => {
  for (const audience of Object.keys(AUDIENCE_LABEL) as Audience[]) {
    for (const category of CATEGORIES) {
      const session = sessionOf(audience, category);
      assert.deepEqual([sessionAudience(session), sessionCategory(session)], [audience, category]);
    }
  }
});
