// The orders of events that seven reviews found a screen acting on an older answer in, one test each, and then the
// same events in random orders.

import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import type { PreviewSnapshot } from "../shared/route.ts";
import { changed, previewQuery, profileRows, refreshUsage, savedAs, scheduleTurned, untilScheduleTurns } from "./preview-rows.ts";

/** Lets everything that is not waiting for the server happen. */
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

/** What an answer was computed from. */
interface Basis {
  revision: string;
  config: number;
  usage: number;
}

interface Request extends Partial<Basis> {
  forced: boolean;
  settle(failure?: Error): void;
}

/**
 * A server, the way to it, and the screens. As in server/preview.ts a request reads the saved policy first, then
 * Paseo's config, then the usage, which a forced one has fetched again. As in Paseo a policy's revision is a hash of
 * its contents, so an earlier one can come back, and the push after a save only makes the client read what is saved now.
 */
function world(t: TestContext, { retry = 0 } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry, retryDelay: 0 } } });
  const server: Basis = { revision: "a", config: 1, usage: 1 };
  const requests: Request[] = [];
  let arrivals = 0;
  let reads = 0;
  let screensAt: string | null = null;

  const ask = (forced: boolean) =>
    new Promise<PreviewSnapshot>((resolve, reject) => {
      if (!forced) reads += 1;
      const request: Request = {
        forced,
        settle(failure) {
          if (failure) return reject(failure);
          arrivals += 1;
          resolve({
            policyRevision: request.revision,
            fetchedAt: String(arrivals),
            knownProviders: [String(request.config)],
            disabledProviders: [String(request.usage)],
          } as PreviewSnapshot);
        },
      };
      requests.push(request);
    });
  const options = (enabled = true) => ({ ...previewQuery(client, () => ask(false)), staleTime: 60_000, enabled });
  let observer: QueryObserver<any, any, any, any, any> | undefined;

  const w = {
    client,
    server,
    requests,
    reads: () => reads,
    screensAt: () => screensAt,
    /** The server goes on with a request by one step; false when it has nothing left to read. */
    step(request: Request): boolean {
      if (request.revision === undefined) request.revision = server.revision;
      else if (request.config === undefined) request.config = server.config;
      else if (request.usage === undefined) request.usage = request.forced ? (server.usage += 1) : server.usage;
      else return false;
      return true;
    },
    /** The server computes the answers to all requests; they are on their way. */
    compute() {
      for (const request of requests) while (w.step(request));
    },
    /** The answer to one request arrives, or its failure. */
    deliver(request: Request, failure?: Error) {
      requests.splice(requests.indexOf(request), 1);
      while (!failure && w.step(request));
      request.settle(failure);
    },
    /** All requests are answered, the oldest first, and those made because of it. */
    async answer(failure?: Error) {
      await tick();
      while (requests.length) {
        w.deliver(requests[0], failure);
        await tick();
      }
    },
    /** A render with the policy as this client holds it. */
    render(revision: string | null) {
      screensAt = revision;
    },
    /** A render and its effect. */
    see(revision: string | null) {
      w.render(revision);
      savedAs(client, revision);
    },
    open() {
      observer = new QueryObserver(client, options());
      observer.subscribe(() => {});
    },
    disable: () => observer!.setOptions(options(false)),
    close: () => observer!.destroy(),
    refresh() {
      const done = refreshUsage(client, () => ask(true));
      const refresh = { state: "pending", error: undefined as unknown, request: requests.at(-1)! };
      done.then(
        () => (refresh.state = "resolved"),
        (error) => ((refresh.state = "rejected"), (refresh.error = error)),
      );
      return refresh;
    },
    rows: () => profileRows(client, screensAt),
    current: () => basisOf(w.rows().current),
    shown: () => basisOf(w.rows().shown),
  };
  t.after(() => (observer?.destroy(), client.clear()));
  return w;
}

const basisOf = (answer: PreviewSnapshot | undefined): Basis | undefined =>
  answer && {
    revision: answer.policyRevision,
    config: Number(answer.knownProviders[0]),
    usage: Number(answer.disabledProviders[0]),
  };

/** Screens open and showing the first answer. */
async function opened(t: TestContext, options?: { retry: number }) {
  const w = world(t, options);
  w.see("a");
  w.open();
  await w.answer();
  assert.deepEqual(w.current(), { revision: "a", config: 1, usage: 1 });
  return w;
}

const down = new Error("down");

test("the config written again while the re-read for the first write is under way", async (t) => {
  for (const cached of [true, false]) {
    const w = cached ? await opened(t) : world(t);
    if (!cached) {
      w.see("a");
      w.open();
    }
    w.server.config = 2;
    changed(w.client);
    await tick();
    w.compute(); // the re-read has read the second config
    const [first] = w.requests.slice(-1);
    w.server.config = 3;
    changed(w.client);
    assert.equal(w.current(), undefined);
    w.deliver(first);
    assert.equal(w.current(), undefined);
    await tick();
    assert.equal(w.current(), undefined);
    await w.answer();
    assert.equal(w.current()?.config, 3);
  }
});

test("a schedule turns: every screen tells of it, the preview is read again once, and the answer from before is not acted on", async (t) => {
  const w = await opened(t);
  const before = w.rows().shown!;
  for (let screen = 0; screen < 3; screen++) scheduleTurned(w.client, before);
  assert.equal(w.current(), undefined);
  await tick();
  assert.equal(w.reads(), 2);
  await w.answer();
  assert.notEqual(w.rows().current, undefined);
  // The timer of a screen that still waited for the answer before asks for nothing.
  scheduleTurned(w.client, before);
  await tick();
  assert.deepEqual([w.reads(), w.rows().current !== undefined], [2, true]);
});

test("a policy saved while a schedule turns: what comes is of the policy as saved", async (t) => {
  const w = await opened(t);
  scheduleTurned(w.client, w.rows().shown!);
  await tick();
  w.server.revision = "b";
  w.see("b");
  await w.answer();
  assert.equal(w.current()?.revision, "b");
});

test("the next schedule to turn is waited for, and a server whose clock is behind is not asked without a pause", () => {
  const shown = (...turns: (number | null | undefined)[]) =>
    ({ effectiveRows: turns.map((nextChangeAt) => ({ schedule: nextChangeAt === undefined ? null : { active: true, nextChangeAt } })) }) as unknown as PreviewSnapshot;
  assert.deepEqual([undefined, shown(), shown(undefined, null)].map((one) => untilScheduleTurns(one, 1000)), [null, null, null]);
  assert.equal(untilScheduleTurns(shown(undefined, 90_000, 61_000, null), 1000), 61_000);
  assert.equal(untilScheduleTurns(shown(1000), 1000), 15_000);
});

test("a policy saved back to an earlier one does not bring back the answer shown for it then", async (t) => {
  const w = await opened(t);
  w.server.revision = "b";
  w.see("b");
  await w.answer();
  assert.equal(w.shown()?.revision, "b");
  w.server.revision = "a";
  w.see("a");
  await tick();
  assert.deepEqual([w.shown()?.revision, w.current()], ["b", undefined]);
  await w.answer();
  assert.equal(w.current()?.revision, "a");
});

test("offline as the browser sees it, a usage refresh still reads the preview again before it is done", async (t) => {
  const w = await opened(t);
  onlineManager.setOnline(false);
  t.after(() => onlineManager.setOnline(true));
  const refresh = w.refresh();
  w.deliver(w.requests[0]);
  await tick();
  assert.deepEqual([refresh.state, w.reads()], ["pending", 2]);
  await w.answer();
  assert.deepEqual([refresh.state, w.current()?.usage], ["resolved", 2]);
});

test("a usage refresh fails when the forced read fails, and when the read after it does", async (t) => {
  const w = await opened(t);
  const forcedFails = w.refresh();
  await w.answer(down);
  assert.deepEqual([forcedFails.state, forcedFails.error, w.reads()], ["rejected", down, 1]);

  const rereadFails = w.refresh();
  w.deliver(w.requests[0]);
  await tick();
  await w.answer(down);
  assert.deepEqual([rereadFails.state, rereadFails.error], ["rejected", down]);

  // An error from before does not count against the next one.
  const works = w.refresh();
  w.deliver(w.requests[0]);
  await tick();
  assert.equal(works.state, "pending");
  await w.answer();
  assert.deepEqual([works.state, w.current()?.usage], ["resolved", 3]);
});

test("a usage refresh is not done with an answer asked for before it", async (t) => {
  const w = await opened(t);
  void w.client.refetchQueries(); // a read of the screens' own, under way
  await tick();
  w.compute();
  const [before] = w.requests;
  const refresh = w.refresh();
  w.deliver(w.requests[1]);
  await tick();
  w.deliver(before);
  await tick();
  assert.deepEqual([refresh.state, w.shown()?.usage, w.current()], ["pending", 1, undefined]);
  await w.answer();
  assert.deepEqual([refresh.state, w.current()?.usage], ["resolved", 2]);
});

test("a usage refresh ends when nobody looks at the preview any more", async (t) => {
  // Closed, or its settings loading again, before the forced read is back: nothing reads the preview, so none is awaited.
  for (const leave of ["close", "disable"] as const) {
    const w = await opened(t);
    const refresh = w.refresh();
    w[leave]();
    await w.answer();
    assert.deepEqual([refresh.state, w.reads(), w.current()], ["resolved", 1, undefined], leave);
  }
  // Never opened.
  const w = world(t);
  const refresh = w.refresh();
  await w.answer();
  assert.equal(refresh.state, "resolved");
});

test("a usage refresh whose screen closes during the re-read waits for that read", async (t) => {
  for (const failure of [undefined, down]) {
    const w = await opened(t);
    const refresh = w.refresh();
    w.deliver(w.requests[0]);
    await tick();
    w.close();
    await tick();
    assert.equal(refresh.state, "pending");
    await w.answer(failure);
    assert.deepEqual([refresh.state, w.shown()?.usage], failure ? ["rejected", 1] : ["resolved", 2]);
  }
  // Dropped by another change with nobody left to read again.
  const w = await opened(t);
  const refresh = w.refresh();
  w.deliver(w.requests[0]);
  await tick();
  w.close();
  changed(w.client);
  await tick();
  assert.equal(refresh.state, "resolved");
});

test("a policy saved here while a read is under way: the old answer is not acted on, held before or not", async (t) => {
  for (const cached of [true, false]) {
    const w = cached ? await opened(t) : world(t);
    if (cached) void w.client.refetchQueries();
    else {
      w.see("a");
      w.open();
    }
    await tick();
    w.compute();
    const [old] = w.requests;
    w.server.revision = "b";
    w.render("b"); // rendered with the new policy, its effect still to come
    assert.equal(w.current(), undefined);
    w.see("b");
    await tick();
    w.deliver(old);
    await tick();
    assert.equal(w.current(), undefined);
    assert.equal(w.rows().loading, !cached);
    await w.answer();
    assert.equal(w.current()?.revision, "b");
  }
});

test("a policy saved on another client: its answer is not acted on before we hear of it, and is after", async (t) => {
  const w = await opened(t);
  w.server.revision = "b";
  void w.client.refetchQueries();
  await w.answer();
  assert.equal(w.current(), undefined);
  w.see("b");
  await w.answer();
  assert.equal(w.current()?.revision, "b");
});

test("a policy saved on another client and saved back before we heard: the read is tried again", async (t) => {
  // We never hear of another revision, so no change makes us ask again.
  const w = await opened(t, { retry: 3 });
  w.server.revision = "b";
  void w.client.refetchQueries();
  await tick();
  w.compute();
  w.server.revision = "a";
  w.see("a");
  w.deliver(w.requests[0]);
  for (let waits = 0; !w.requests.length && waits < 50; waits++) await new Promise((resolve) => setTimeout(resolve, 1));
  await w.answer();
  assert.deepEqual([w.current()?.revision, w.reads()], ["a", 3]);
});

test("a read that fails leaves the last answer on screen, nothing to act on, and says so until one works", async (t) => {
  const w = await opened(t);
  void w.client.refetchQueries(); // nothing has changed that we know of
  await w.answer(down);
  const { failed, loading } = w.rows();
  assert.deepEqual([w.shown()?.revision, w.current(), failed, loading], ["a", undefined, true, false]);
  void w.client.refetchQueries();
  await w.answer();
  assert.deepEqual([w.current()?.revision, w.rows().failed], ["a", false]);
});

test("a first read that fails is a failure, not loading", async (t) => {
  const w = world(t);
  w.see("a");
  w.open();
  assert.equal(w.rows().loading, true);
  await w.answer(down);
  assert.deepEqual([w.rows().failed, w.rows().loading, w.shown()], [true, false, undefined]);
});

test("a policy saved while the usage is being fetched stays the one acted on", async (t) => {
  const w = await opened(t);
  const refresh = w.refresh();
  w.compute(); // the forced read has read the policy before
  w.server.revision = "b";
  w.see("b");
  await tick();
  w.deliver(w.requests.find((request) => request.forced)!);
  assert.equal(w.current(), undefined);
  await tick();
  assert.equal(w.current(), undefined);
  await w.answer();
  assert.deepEqual([refresh.state, w.current()], ["resolved", { revision: "b", config: 1, usage: 2 }]);
});

test("the screens mounted together are each told of a change: one read for all", async (t) => {
  const w = await opened(t);
  w.server.config = 2;
  changed(w.client);
  changed(w.client);
  await w.answer();
  assert.deepEqual([w.current()?.config, w.reads()], [2, 2]);
});

test("a change at the very moment the first answer lands is read for all the same", async (t) => {
  // Landed but not held yet, the read can no longer be dropped; asking again too early only joins it.
  for (let turns = 0; turns <= 8; turns++) {
    const w = world(t);
    w.see("a");
    w.open();
    w.deliver(w.requests[0]);
    for (let turn = 0; turn < turns; turn++) await null;
    w.server.revision = "b";
    w.see("b");
    await w.answer();
    assert.equal(w.current()?.revision, "b", `${turns} turns later`);
  }
});

/** Numbers from 0 up to 1, the same ones for the same seed (mulberry32). */
function randomFrom(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** One run of random events; `log` gets their names. After each one what the screens may do is checked. */
async function shuffled(t: TestContext, seed: number, log: string[]) {
  const random = randomFrom(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const w = world(t);
  const { server } = w;
  const refreshes: ReturnType<typeof w.refresh>[] = [];
  /** Config writes whose notice is on its way. */
  const notices: number[] = [];
  let toldConfig = 1;
  let pushes = 0;
  let lastShown = 0;

  const check = () => {
    const current = w.current();
    const refreshed = refreshes.filter(({ state }) => state === "resolved").map(({ request }) => request.usage!);
    if (current) {
      assert.equal(current.revision, w.screensAt(), "I1: current is for another policy than the screens hold");
      assert.ok(current.config >= toldConfig, "I1: current is from before the config we were told of");
      assert.ok(current.usage >= Math.max(1, ...refreshed), "I1: current is from before the usage was refreshed");
    }
    for (const usage of refreshed) assert.ok((w.shown()?.usage ?? 0) >= usage, "a refresh was done before its answer was held");
    const arrival = Number(w.rows().shown?.fetchedAt ?? 0);
    assert.ok(arrival >= lastShown, "I2: shown went back");
    lastShown = arrival;
  };
  const save = () => {
    server.revision = pick(["a", "b", "c"].filter((revision) => revision !== server.revision));
    pushes += 1; // to every client, also the one that saved
  };
  const learn = () => {
    w.render(server.revision);
    check();
    w.see(server.revision);
  };
  const deliverPush = () => {
    pushes -= 1;
    learn();
  };
  const deliverNotice = () => {
    toldConfig = notices.shift()!;
    for (let screens = pick([1, 2]); screens > 0; screens--) changed(w.client);
  };
  const ofScreens = () => w.requests.filter((request) => !request.forced);
  const forced = () => w.requests.filter((request) => request.forced);
  const events: [name: string, possible: () => boolean, run: () => unknown][] = [
    // Paseo refuses a save from a client that does not hold the policy as saved now.
    ["saved here", () => w.screensAt() === server.revision, () => (save(), learn())],
    ["saved on another client", () => true, save],
    ["push delivered", () => pushes > 0, deliverPush],
    ["config written", () => true, () => notices.push((server.config += 1))],
    ["config notice delivered", () => notices.length > 0, deliverNotice],
    ["server reads on", () => w.requests.length > 0, () => w.step(pick(w.requests))],
    ["answer delivered", () => ofScreens().length > 0, () => w.deliver(pick(ofScreens()))],
    ["read fails", () => ofScreens().length > 0, () => w.deliver(pick(ofScreens()), down)],
    ["screens read again", () => true, () => void w.client.refetchQueries()],
    ["usage refresh started", () => refreshes.length < 4, () => refreshes.push(w.refresh())],
    ["forced read delivered", () => forced().length > 0, () => w.deliver(pick(forced()))],
  ];

  w.see("a");
  w.open();
  // Short runs too: what is left in the end is checked once a run.
  for (let steps = 3 + Math.floor(random() * 38); steps > 0; steps--) {
    const [name, , run] = pick(events.filter(([, possible]) => possible()));
    log.push(name);
    run();
    check();
    // The next event comes when all is quiet, or in the middle of what this one set off.
    if (random() < 0.6) await tick();
    else for (let turns = pick([0, 1, 2, 3, 5, 8]); turns > 0; turns--) await null;
    check();
  }

  log.push("(all delivered)");
  await tick();
  while (pushes || notices.length || w.requests.length) {
    if (pushes) deliverPush();
    if (notices.length) deliverNotice();
    if (w.requests.length) w.deliver(w.requests[0]);
    check();
    await tick();
    check();
  }
  if (w.rows().failed) {
    log.push("(read again after a failure)");
    void w.client.refetchQueries();
    await w.answer();
    check();
  }
  assert.deepEqual(w.current(), server, "I3: current is not what the server would answer now");
  assert.ok(refreshes.every(({ state }) => state !== "pending"), "I3: a refresh never ended");
}

test("whatever the order of events, only an answer that still holds is acted on, and in the end there is one", async (t) => {
  for (let seed = 1; seed <= 2000; seed++) {
    const log: string[] = [];
    try {
      await shuffled(t, seed, log);
    } catch (error) {
      throw new Error(`seed ${seed}: ${(error as Error).message}\n${log.join("\n")}`, { cause: error });
    }
  }
});
