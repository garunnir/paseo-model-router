// The orders of events that six reviews found a screen acting on an older answer in, kept as they were found.

import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import type { PreviewSnapshot } from "../shared/route.ts";
import { previewQuery, profileRows, readAgain } from "./preview-rows.ts";

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

/** A server that stamps its answer when the request arrives and sends it when let go, and screens at one revision. */
function world() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const server = { revision: "a", config: "c1", down: false, reads: 0 };
  const waiting: (() => void)[] = [];
  const read = async () => {
    server.reads += 1;
    const { down } = server;
    // `fetchedAt` stands in for what was read of Paseo's config.
    const answer = { policyRevision: server.revision, fetchedAt: server.config } as PreviewSnapshot;
    await new Promise<void>((resolve) => waiting.push(resolve));
    if (down) throw new Error("down");
    return answer;
  };
  let observer: QueryObserver<PreviewSnapshot, Error, PreviewSnapshot, PreviewSnapshot, (string | null)[]> | undefined;
  let screensAt: string | null = null;
  return {
    client,
    server,
    /** The screens learn the saved revision: what a render of useProfileRows does. */
    async see(revision: string) {
      screensAt = revision;
      const options = { ...previewQuery(revision, read), staleTime: 60_000 };
      if (observer) observer.setOptions(options);
      else (observer = new QueryObserver(client, options)).subscribe(() => {});
      await tick();
    },
    /** Lets the requests go, oldest first (or the one at `index`). */
    async answer(index?: number) {
      if (index === undefined) while (waiting.length) (waiting.shift()!(), await tick());
      else (waiting.splice(index, 1)[0](), await tick());
    },
    rows: () => profileRows(client, screensAt),
    stop: () => (observer?.destroy(), client.clear()),
  };
}

test("an answer on its way when the policy is saved is not taken for the new policy's, cached data or not", async (t) => {
  const w = world();
  t.after(w.stop);
  await w.see("a"); // nothing cached: the first read is still on its way
  w.server.revision = "b";
  await w.see("b");
  await w.answer(1); // the new policy's answer first
  await w.answer(0); // then the late one
  assert.equal(w.rows().current?.policyRevision, "b");
  assert.equal(w.rows().shown?.policyRevision, "b");
});

test("after a save or a reset the rows of the policy before are shown, and nothing is acted on until the new ones are there", async (t) => {
  const w = world();
  t.after(w.stop);
  await w.see("a");
  await w.answer();
  assert.equal(w.rows().current?.policyRevision, "a");
  w.server.revision = "b";
  await w.see("b");
  assert.deepEqual([w.rows().shown?.policyRevision, w.rows().current, w.rows().loading], ["a", undefined, false]);
  await w.answer();
  assert.equal(w.rows().current?.policyRevision, "b");
});

test("an answer computed from another client's save is not kept under the revision it was asked under", async (t) => {
  const w = world();
  t.after(w.stop);
  w.server.revision = "b"; // saved on another client; these screens have not heard yet
  await w.see("a");
  await w.answer();
  assert.equal(w.rows().shown, undefined);
  await w.see("b");
  await w.answer();
  w.server.revision = "a"; // the same contents saved again: the same revision
  await w.see("a");
  assert.equal(w.rows().current, undefined);
  await w.answer();
  assert.deepEqual([w.rows().current?.policyRevision, w.server.reads], ["a", 3]);
});

test("when Paseo's config is written a read under way is dropped, and the rows held are not acted on until read again", async (t) => {
  const w = world();
  t.after(w.stop);
  await w.see("a");
  await w.answer();
  void w.client.refetchQueries(); // a read under way: it has read the config as it was
  await tick();
  w.server.config = "c2";
  const told = [readAgain(w.client), readAgain(w.client)]; // two screens mounted, each told
  await tick();
  assert.deepEqual([w.rows().shown?.fetchedAt, w.rows().current], ["c1", undefined]);
  await w.answer();
  await Promise.all(told);
  assert.deepEqual([w.rows().current?.fetchedAt, w.server.reads], ["c2", 3]);
});

test("the same on a first read, with nothing cached: one read after the write, shared by the screens told together", async (t) => {
  const w = world();
  t.after(w.stop);
  await w.see("a");
  w.server.config = "c2";
  const told = [readAgain(w.client), readAgain(w.client)];
  await tick();
  await w.answer();
  await Promise.all(told);
  assert.deepEqual([w.rows().current?.fetchedAt, w.server.reads], ["c2", 2]);
});

test("a read that fails leaves the last answer on screen, nothing to act on, and says so to who asked for it", async (t) => {
  const w = world();
  t.after(w.stop);
  await w.see("a");
  await w.answer();
  // After a save: the new policy's read fails.
  w.server.revision = "b";
  w.server.down = true;
  await w.see("b");
  await w.answer();
  assert.deepEqual([w.rows().shown?.policyRevision, w.rows().current, w.rows().failed, w.rows().loading], ["a", undefined, true, false]);
  // Asked again (the refresh button): told that it failed, then that it worked.
  const failing = assert.rejects(readAgain(w.client), /down/);
  await tick();
  await w.answer();
  await failing;
  w.server.down = false;
  const working = readAgain(w.client);
  await tick();
  await w.answer();
  await working;
  assert.deepEqual([w.rows().current?.policyRevision, w.rows().failed], ["b", false]);
  // The same policy read again and failing: its own rows stay on screen but are not acted on.
  w.server.down = true;
  const again = assert.rejects(readAgain(w.client), /down/);
  await tick();
  await w.answer();
  await again;
  assert.deepEqual([w.rows().shown?.policyRevision, w.rows().current, w.rows().failed], ["b", undefined, true]);
});
