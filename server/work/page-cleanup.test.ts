import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { snapshotFile } from "../paseo/workspace-snapshot.ts";
import { testOutside } from "../test-folder.ts";
import { cancelRepinned, GRACE_MS, sweepWorkPages, type LiveWorkspace } from "./page-cleanup.ts";
import { endWorkPage, namedPage, pagesFolder, readMark, readWorkPage, workIsOpen, writeWorkPage } from "./work-pages.ts";

testOutside();
const start = Date.UTC(2026, 11, 28);
const stamp = new Date(start).toISOString();
const id = "wks_sample";
const active = { workspaceId: id, archivedAt: null, pinnedAt: null };
const archived = { ...active, archivedAt: stamp };
const save = async (...rows: unknown[]) => {
  await mkdir(path.dirname(snapshotFile()), { recursive: true });
  await writeFile(snapshotFile(), JSON.stringify(rows));
};
const sweep = (days: number, fetchWorkspace: (workspace: string) => Promise<LiveWorkspace | null> = async () => {
  throw new Error("unexpected request");
}) => sweepWorkPages(async (_, use) => use({ fetchWorkspace }), () => start + days * GRACE_MS / 7);

test("only a known unpin starts grace, even after archive", async () => {
  await writeWorkPage(id, "overview");
  await assert.rejects(sweep(0), /ENOENT/);
  await save({ workspaceId: id, archivedAt: null });
  await assert.rejects(sweep(0));
  await writeFile(snapshotFile(), "[");
  await assert.rejects(sweep(0));
  for (const rows of [[], [active, archived], [{ ...archived, pinnedAt: stamp }]]) {
    await save(...rows);
    await sweep(0);
    assert.equal(await readMark(id), null);
  }
  await save(active);
  await sweep(0);
  await sweep(6.99);
  assert.equal(await readMark(id), stamp);
  await save({ ...active, pinnedAt: stamp });
  await cancelRepinned();
  assert.equal(await readMark(id), null);
  await save(archived);
  await sweep(8);
  await sweep(14, async () => null);
  assert.ok(workIsOpen(id));
  await sweep(15, async () => null);
  assert.ok(!workIsOpen(id));
  assert.equal(await readMark(id), null);
});

test("expiry rechecks the daemon, snapshot, revision and marker after waits", async () => {
  const revision = await writeWorkPage(id, "original");
  await save(active);
  await sweep(0);
  await assert.rejects(sweepWorkPages(async () => { throw new Error("offline"); }, () => start + GRACE_MS), /offline/);
  for (const result of [null, {}]) {
    await sweep(7, async () => result);
    assert.ok(workIsOpen(id));
  }
  await sweep(7, async () => {
    await save({ ...active, pinnedAt: stamp });
    return active;
  });
  assert.equal(await readMark(id), null);
  await save(active);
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

test("the page of a named work is no workspace's: the sweep neither marks it, nor speaks of it, nor deletes it", async (t) => {
  const logged = t.mock.method(console, "error", () => {}).mock;
  const named = namedPage("0123456789ab", "work/stairs-plan");
  const revision = await writeWorkPage(named, "overview");
  await save(active);
  for (const days of [0, 8, 400]) await sweep(days);
  assert.deepEqual([workIsOpen(named), await readMark(named), logged.callCount()], [true, null, 0]);
  await endWorkPage(named, revision);
  assert.ok(!workIsOpen(named));
});

test("ending and recreating identical text during expiry never inherits the old grace", async () => {
  const workspaceId = "wks_recreated";
  const revision = await writeWorkPage(workspaceId, "same");
  await save({ ...active, workspaceId });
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
