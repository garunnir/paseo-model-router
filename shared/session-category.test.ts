import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CATEGORIES, type Category } from "./policy.ts";
import { atRest, AUDIENCE_LABEL, type Audience, canBeHeld, delegationLabels, type SessionFacts, sessionAudience, sessionCategory, sessionOf } from "./session-category.ts";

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
