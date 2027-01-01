import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { type LiveWorkspace, paseoDatabase, type PinSource, type PinStream } from "../paseo/workspace-pins.ts";
import { testOutside } from "../test-folder.ts";
import { cancelOnRepin, cancelRepinned, GRACE_MS, sweepWorkPages } from "./page-cleanup.ts";
import { clearMark, endWorkPage, namedPage, pagesFolder, readMark, readWorkPage, workIsOpen, writeWorkPage } from "./work-pages.ts";

testOutside();
const start = Date.UTC(2026, 11, 28);
const stamp = new Date(start).toISOString();
const id = "wks_sample";
const active = { workspaceId: id, archivedAt: null, pinnedAt: null };
const archived = { ...active, archivedAt: stamp };
interface Row {
  workspaceId: string;
  archivedAt: string | null;
  pinnedAt?: string | null;
  updatedAt?: string;
}
let saved: Row[] = [];
/** The table as Paseo 0.23.2 has it, in what the code reads of it. */
const save = (...rows: Row[]) => {
  saved = rows;
  const db = new DatabaseSync(paseoDatabase());
  db.exec("CREATE TABLE IF NOT EXISTS workspaces (workspace_id TEXT PRIMARY KEY, updated_at TEXT, archived_at TEXT, record_json TEXT NOT NULL); DELETE FROM workspaces");
  const insert = db.prepare("INSERT INTO workspaces VALUES (?, ?, ?, ?)");
  for (const row of rows) insert.run(row.workspaceId, row.updatedAt ?? row.archivedAt ?? stamp, row.archivedAt, JSON.stringify(row));
  db.close();
};
/** Answers from the rows, as the daemon does: for active workspaces alone. */
const daemon: PinSource["fetchWorkspace"] = async (workspaceId) => saved.find((row) => row.workspaceId === workspaceId && row.archivedAt === null) ?? null;
const through = (fetchWorkspace: PinSource["fetchWorkspace"]) => <T>(_: string, use: (source: PinSource) => Promise<T>) => use({ fetchWorkspace });
const sweep = (days: number, fetchWorkspace = daemon) => sweepWorkPages(through(fetchWorkspace), () => start + days * GRACE_MS / 7);

test("only a known unpin starts grace, even after archive", async (t) => {
  const logged = t.mock.method(console, "error", () => {}).mock;
  await writeWorkPage(id, "overview");
  await sweep(0, async () => active);
  await writeFile(paseoDatabase(), "no database");
  await sweep(0, async () => active);
  assert.equal(logged.callCount(), 2, "a database that is missing or broken is logged");
  rmSync(paseoDatabase());
  save(active);
  await sweep(0, async () => { throw new Error("no answer"); });
  assert.equal(logged.callCount(), 3);
  // No row, no word of the pin in it, pinned in the archive, and a daemon and a row that do not agree.
  const unclear: [Row[], LiveWorkspace | null][] = [
    [[], null],
    [[], active],
    [[{ workspaceId: id, archivedAt: null }], active],
    [[{ workspaceId: id, archivedAt: stamp }], null],
    [[{ ...archived, pinnedAt: stamp }], null],
    [[active], null],
    [[archived], active],
    [[active], {}],
  ];
  for (const [rows, live] of unclear) {
    save(...rows);
    await sweep(0, async () => live);
    assert.equal(await readMark(id), null);
  }
  save(active);
  await sweep(0);
  await sweep(6.99);
  assert.equal(await readMark(id), stamp);
  await cancelRepinned(through(async () => { throw new Error("no answer"); }));
  await cancelRepinned(through(daemon));
  assert.equal(await readMark(id), stamp, "no answer and no pin leave the mark");
  save({ ...active, pinnedAt: stamp });
  await cancelRepinned(through(daemon));
  assert.equal(await readMark(id), null);
  save(archived);
  await sweep(8);
  save({ ...archived, pinnedAt: stamp });
  await cancelRepinned(through(daemon));
  assert.equal(await readMark(id), null, "pinned while it is archived");
  save(archived);
  await sweep(8);
  await sweep(14);
  assert.ok(workIsOpen(id));
  await sweep(15);
  assert.ok(!workIsOpen(id));
  assert.equal(await readMark(id), null);
});

test("expiry rechecks the daemon, the row, the revision and the mark after waits", async (t) => {
  const revision = await writeWorkPage(id, "original");
  save(active);
  await sweep(0);
  await assert.rejects(sweepWorkPages(async () => { throw new Error("offline"); }, () => start + GRACE_MS), /offline/);
  const logged = t.mock.method(console, "error", () => {}).mock;
  await sweep(7, async () => { throw new Error("no answer"); });
  rmSync(paseoDatabase());
  await sweep(7, async () => active);
  assert.deepEqual([workIsOpen(id), await readMark(id), logged.callCount()], [true, stamp, 2]);
  save(active);
  for (const result of [null, {}]) {
    await sweep(7, async () => result);
    assert.ok(workIsOpen(id));
  }
  await sweep(7, async () => {
    save({ ...active, pinnedAt: stamp });
    return active;
  });
  assert.equal(await readMark(id), null);
  save(active);
  await sweep(8);
  await sweep(15, async () => ({ pinnedAt: stamp }));
  assert.equal(await readMark(id), null);
  await sweep(16);
  await sweep(23, async () => {
    await writeWorkPage(id, "edited during check", revision);
    return active;
  });
  assert.equal((await readWorkPage(id)).text, "edited during check");
  await writeFile(path.join(pagesFolder(), id + ".unpinned"), "0");
  await sweep(24, async () => active);
  assert.ok(workIsOpen(id), "a truncated timestamp cannot authorize deletion");
  await writeFile(path.join(pagesFolder(), id + ".unpinned"), stamp);
  await sweep(24, async () => active);
  assert.ok(!workIsOpen(id));
});

for (const background of [false, true]) test(`a pin taken back before anybody looked cancels the grace, and the next unpin seen starts seven new days (${background ? "background" : "foreground"})`, async () => {
  const workspaceId = `wks_briefly_${background}`;
  const page = { ...active, workspaceId };
  await writeWorkPage(workspaceId, "overview");
  save(page);
  await sweep(0);
  type Observer = Parameters<ReturnType<PinStream["observeWorkspaces"]>["subscribe"]>[0];
  let observer: Observer | undefined;
  let stopped = false;
  let asked: Parameters<PinStream["observeWorkspaces"]>[0];
  const observeWorkspaces = (options: typeof asked) => {
    asked = options;
    return { subscribe: (given: Observer) => { observer = given; } };
  };
  const stream = { observeWorkspaces } as unknown as PinStream;
  const stop = cancelOnRepin((_, follow) => { follow(stream); return () => { stopped = true; }; }, through(daemon));
  // As the daemon does: of a background workspace only to who asked for them.
  const tell = (payload: object) => (!background || asked?.filter?.includeBackground) && observer?.update({ type: "workspace_update", payload } as Parameters<Observer["update"]>[0]);
  const settle = () => clearMark("wks_other"); // Changes of marks are made one after the other.

  // What does not say pinned leaves the mark.
  tell({ kind: "upsert", workspace: { id: workspaceId, pinnedAt: null } });
  tell({ kind: "upsert", workspace: { id: workspaceId } });
  tell({ kind: "upsert", workspace: { id: "wks_other", pinnedAt: stamp } });
  tell({ kind: "remove", id: workspaceId });
  await settle();
  assert.equal(await readMark(workspaceId), stamp);

  // Fifty seconds before the end it is pinned, twenty before it is not: each look at the state sees it unpinned.
  const second = 1 / 86_400;
  await cancelRepinned(through(daemon));
  tell({ kind: "upsert", workspace: { id: workspaceId, pinnedAt: stamp } });
  tell({ kind: "upsert", workspace: { id: workspaceId, pinnedAt: null } });
  await settle();
  await cancelRepinned(through(daemon));
  await sweep(7);
  assert.ok(workIsOpen(workspaceId));
  assert.equal(await readMark(workspaceId), new Date(start + GRACE_MS).toISOString());
  await sweep(14 - second);
  assert.ok(workIsOpen(workspaceId));
  await sweep(14);
  assert.ok(!workIsOpen(workspaceId));
  stop();
  assert.ok(stopped);
});

test("a pin taken back in the archive, of which nobody is told, cancels the grace too", async () => {
  const workspaceId = "wks_archive";
  const at = (days: number) => new Date(start + days * GRACE_MS / 7).toISOString();
  const row = { ...active, workspaceId };
  await writeWorkPage(workspaceId, "overview");
  save(row);
  await sweep(0);
  // The archive itself, and a change before the unpin was seen, say nothing of a pin.
  save({ ...row, archivedAt: at(1), updatedAt: at(1) });
  await cancelRepinned(through(daemon));
  await sweep(2);
  assert.equal(await readMark(workspaceId), stamp);
  save({ ...row, archivedAt: at(1), updatedAt: at(6.999) });
  await sweep(7);
  assert.ok(workIsOpen(workspaceId));
  await sweep(7.01);
  assert.equal(await readMark(workspaceId), at(7.01));
  await cancelRepinned(through(daemon));
  await sweep(14);
  assert.equal(await readMark(workspaceId), at(7.01), "the same change cancels only once");
  // Between the decision and the deletion.
  await sweep(14.01, async () => {
    save({ ...row, archivedAt: at(1), updatedAt: at(14.009) });
    return null;
  });
  assert.ok(workIsOpen(workspaceId));
  await sweep(14.02);
  await sweep(21.02);
  assert.ok(!workIsOpen(workspaceId));
});

test("the page of a named work is no workspace's: the sweep neither marks it, nor speaks of it, nor deletes it", async (t) => {
  const logged = t.mock.method(console, "error", () => {}).mock;
  const named = namedPage("0123456789ab", "work/stairs-plan");
  const revision = await writeWorkPage(named, "overview");
  save(active);
  for (const days of [0, 8, 400]) await sweep(days);
  assert.deepEqual([workIsOpen(named), await readMark(named), logged.callCount()], [true, null, 0]);
  await endWorkPage(named, revision);
  assert.ok(!workIsOpen(named));
});

test("ending and recreating identical text during expiry never inherits the old grace", async () => {
  const workspaceId = "wks_recreated";
  const revision = await writeWorkPage(workspaceId, "same");
  save({ ...active, workspaceId });
  await sweep(0);
  await sweep(7, async (requested) => {
    assert.equal(requested, workspaceId);
    await endWorkPage(workspaceId, revision);
    assert.equal(await writeWorkPage(workspaceId, "same"), revision);
    return active;
  });
  assert.ok(workIsOpen(workspaceId));
  assert.equal(await readMark(workspaceId), null);
});
