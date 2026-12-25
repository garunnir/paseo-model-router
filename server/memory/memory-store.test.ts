import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { type MemoryEntry, type MemoryState, SESSION_MAX, sessionSize } from "../../shared/memory.ts";
import type { ChangeResult } from "./apply-change.ts";
import { createMemoryStore, type MemoryStore } from "./memory-store.ts";
import { projectKey } from "./project-key.ts";

const root = mkdtempSync(path.join(tmpdir(), "model-router-memory-"));
after(() => rmSync(root, { recursive: true, force: true }));
let files = 0;
const newFile = () => path.join(root, `home-${++files}`, "memory.json");
const saved = (file: string) => JSON.parse(readFileSync(file, "utf8")).entries as MemoryEntry[];

const SAID = { kind: "said", quote: "앞으로 짧게", agentId: "a", messageId: "msg_1_a", at: "2026-12-23T00:00:00.000Z" } as const;
const state = (text: string, rest: Partial<MemoryState> = {}): MemoryState => ({ text, category: "dev", project: null, status: "active", source: SAID, ...rest });
const record = (store: MemoryStore, text: string, rest: Partial<MemoryState> = {}) => store.change({ kind: "record", ...state(text, rest) });
const active = async (store: MemoryStore) => (await store.read()).filter(({ status }) => status === "active").map(({ text }) => text);
async function made(change: Promise<ChangeResult>): Promise<MemoryEntry> {
  const result = await change;
  assert.equal(result.status, "done", JSON.stringify(result));
  assert.ok(result.entry);
  return result.entry;
}
async function refused(change: Promise<ChangeResult>, reason: RegExp) {
  const result = await change;
  assert.equal(result.status, "refused");
  assert.match(result.status === "refused" ? result.reason : "", reason);
}

describe("changing the memory", () => {
  it("an entry just recorded is taken back by an undo", async () => {
    const file = newFile();
    const store = createMemoryStore(file);
    const entry = await made(record(store, "  답은\n 짧게 "));
    assert.equal(entry.text, "답은 짧게");
    assert.deepEqual(saved(file), [entry]);
    assert.deepEqual(await store.change({ kind: "undo", id: entry.id, rev: entry.rev }), { status: "done", entry: null });
    assert.deepEqual(saved(file), []);
    assert.deepEqual(readdirSync(path.dirname(file)), ["memory.json"]);
  });
  it("a replacement keeps the ID, and an undo brings the old entry back once", async () => {
    const store = createMemoryStore(newFile());
    const old = await made(record(store, "답은 짧게"));
    const now = await made(record(store, "답은 길게", { replaces: old.id }));
    assert.deepEqual([now.id, now.text, now.replaces], [old.id, "답은 길게", undefined]);
    assert.equal((await store.read()).length, 1);
    const back = await made(store.change({ kind: "undo", id: now.id, rev: now.rev }));
    assert.deepEqual([back.text, back.category], ["답은 짧게", "dev"]);
    // A second press must not remove the instruction it brought back.
    await refused(store.change({ kind: "undo", id: back.id, rev: back.rev }), /되돌릴 것이 없습니다/);
    await refused(record(store, "x", { replaces: "nobody" }), /nobody/);
  });
  it("a candidate for a replacement leaves the entry alone until it is approved", async () => {
    const store = createMemoryStore(newFile());
    const old = await made(record(store, "답은 짧게"));
    const candidate = await made(record(store, "답은 길게", { status: "pending", replaces: old.id }));
    assert.notEqual(candidate.id, old.id);
    assert.equal((await store.read()).find((entry) => entry.id === old.id)?.text, "답은 짧게");
    const approved = await made(store.change({ kind: "approve", id: candidate.id, rev: candidate.rev }));
    assert.deepEqual([approved.id, approved.text, approved.status], [old.id, "답은 길게", "active"]);
    assert.equal((await store.read()).length, 1);
    assert.equal((await made(store.change({ kind: "undo", id: approved.id, rev: approved.rev }))).text, "답은 짧게");
  });
  it("words found on a second try settle the candidate, together with the entry that one was to replace", async () => {
    const store = createMemoryStore(newFile());
    const old = await made(record(store, "답은 짧게"));
    const candidate = await made(record(store, "답은 길게", { status: "pending", replaces: old.id }));
    const settled = await made(record(store, "답은 길게", { replaces: candidate.id }));
    assert.deepEqual([settled.id, settled.status], [old.id, "active"]);
    assert.deepEqual(await store.read(), [settled]);
  });
  it("an approval is taken back to a candidate; a candidate whose target was deleted stands for itself", async () => {
    const store = createMemoryStore(newFile());
    const old = await made(record(store, "답은 짧게"));
    const candidate = await made(record(store, "답은 길게", { status: "pending", replaces: old.id }));
    await store.change({ kind: "delete", id: old.id, rev: old.rev });
    const approved = await made(store.change({ kind: "approve", id: candidate.id, rev: candidate.rev }));
    assert.equal(approved.id, candidate.id);
    const back = await made(store.change({ kind: "undo", id: approved.id, rev: approved.rev }));
    assert.equal(back.status, "pending");
  });
  it("the user edits, adds and deletes by hand; an edited entry still shows the words it came from", async () => {
    const store = createMemoryStore(newFile());
    const entry = await made(record(store, "답은 짧게"));
    const edited = await made(store.change({ kind: "edit", id: entry.id, rev: entry.rev, text: "답은 세 줄로", category: "art", project: "p" }));
    assert.deepEqual([edited.text, edited.category, edited.project], ["답은 세 줄로", "art", "p"]);
    assert.deepEqual([edited.source.kind, edited.source.quote], ["manual", SAID.quote]);
    const added = await made(store.change({ kind: "add", text: "존댓말", category: "common", project: null }));
    assert.deepEqual([added.status, added.source.kind], ["active", "manual"]);
    assert.deepEqual(await store.change({ kind: "delete", id: edited.id, rev: edited.rev }), { status: "done", entry: null });
    assert.deepEqual(await store.read(), [added]);
  });
  it("forget removes global and same-project entries by ID+text, refuses missing IDs, edited text, and other-project entries", async () => {
    const store = createMemoryStore(newFile());
    const globalEntry = await made(record(store, "전역 규칙", { project: null }));
    const shopEntry = await made(record(store, "쇼핑 규칙", { project: "z:/work/shop/.git" }));
    const otherEntry = await made(record(store, "다른 프로젝트 규칙", { project: "z:/work/other/.git" }));

    await refused(store.change({ kind: "forget", id: "nobody", text: "전역 규칙", project: "z:/work/shop/.git" }), /nobody/);
    await refused(store.change({ kind: "forget", id: otherEntry.id, text: otherEntry.text, project: "z:/work/shop/.git" }), /another project \(other\)/);
    await refused(store.change({ kind: "forget", id: otherEntry.id, text: otherEntry.text, project: null }), /another project \(other\)/);
    await refused(store.change({ kind: "forget", id: shopEntry.id, text: "예전 규칙", project: "z:/work/shop/.git" }), /바뀌었습니다.*쇼핑 규칙/);

    const removedShop = await store.change({ kind: "forget", id: shopEntry.id, text: "쇼핑 규칙", project: "z:/work/shop/.git" });
    assert.equal(removedShop.status, "done");
    assert.equal(removedShop.entry, null);
    assert.equal(removedShop.removed?.id, shopEntry.id);

    const removedGlobal = await store.change({ kind: "forget", id: globalEntry.id, text: "전역 규칙", project: "z:/work/shop/.git" });
    assert.equal(removedGlobal.status, "done");
    assert.equal(removedGlobal.removed?.id, globalEntry.id);

    assert.deepEqual(await store.read(), [otherEntry]);
  });
  it("a press that saw an older state changes nothing, and tells what is there now", async () => {
    const store = createMemoryStore(newFile());
    const entry = await made(record(store, "답은 짧게"));
    const edited = await made(store.change({ kind: "edit", id: entry.id, rev: entry.rev, text: "답은 길게", category: "dev", project: null }));
    for (const kind of ["undo", "delete", "approve"] as const) {
      const result = await store.change({ kind, id: entry.id, rev: entry.rev });
      assert.equal(result.status, "refused");
      assert.deepEqual(result.entry, edited);
    }
    assert.deepEqual(await store.read(), [edited]);
  });
  it("the same instruction is not kept twice", async () => {
    const store = createMemoryStore(newFile());
    await made(record(store, "답은 짧게"));
    await refused(record(store, "답은 짧게"), /이미/);
    await refused(record(store, "답은 짧게", { status: "pending" }), /이미/);
    await made(record(store, "답은 짧게", { category: "art" }));
  });
});

describe("one instruction is one active entry", () => {
  it("the user's words found on a second try take the candidate's place, also when the agent does not name it", async () => {
    const store = createMemoryStore(newFile());
    const old = await made(record(store, "답은 짧게"));
    const alone = await made(record(store, "존댓말", { status: "pending" }));
    assert.equal((await made(record(store, "존댓말"))).id, alone.id);
    await made(record(store, "답은 길게", { status: "pending", replaces: old.id }));
    assert.equal((await made(record(store, "답은 길게"))).id, old.id);
    assert.deepEqual((await store.read()).map(({ text, status }) => [text, status]), [["답은 길게", "active"], ["존댓말", "active"]]);
  });
  it("a candidate that says what now holds is gone, whichever change made it hold", async () => {
    const store = createMemoryStore(newFile());
    const old = await made(record(store, "답은 짧게"));
    await made(record(store, "답은 길게", { status: "pending" }));
    await made(record(store, "답은 길게", { replaces: old.id }));
    await made(record(store, "존댓말", { status: "pending" }));
    await made(store.change({ kind: "add", text: "존댓말", category: "dev", project: null }));
    assert.deepEqual((await store.read()).map(({ text, status }) => [text, status]), [["답은 길게", "active"], ["존댓말", "active"]]);
  });
  it("no change pushes aside a candidate that is to replace another entry: the user is told to approve it", async () => {
    const store = createMemoryStore(newFile());
    const old = await made(record(store, "답은 짧게"));
    const other = await made(record(store, "답은 길게"));
    const edited = await made(store.change({ kind: "edit", id: other.id, rev: other.rev, text: "존댓말", category: "dev", project: null }));
    const candidate = await made(record(store, "답은 길게", { status: "pending", replaces: old.id }));
    const before = await store.read();
    const reason = new RegExp(`「답은 길게」.*「답은 짧게」.*${candidate.id}.*승인`);
    await refused(store.change({ kind: "add", text: "답은 길게", category: "dev", project: null }), reason);
    await refused(store.change({ kind: "edit", id: edited.id, rev: edited.rev, text: "답은 길게", category: "dev", project: null }), reason);
    await refused(store.change({ kind: "undo", id: edited.id, rev: edited.rev }), reason);
    // Nor a record that puts the candidate's words in the place of a third entry.
    await refused(record(store, "답은 길게", { replaces: edited.id }), reason);
    assert.deepEqual(await store.read(), before);
    // The entry it is to replace, edited to say the same: that is what the candidate asked for.
    await made(store.change({ kind: "edit", id: old.id, rev: old.rev, text: "답은 길게", category: "dev", project: null }));
    assert.deepEqual((await store.read()).map(({ text, status }) => [text, status]), [["답은 길게", "active"], ["존댓말", "active"]]);
  });
  it("an undo that would bring back what was recorded again meanwhile is refused, and names that entry", async () => {
    const store = createMemoryStore(newFile());
    const old = await made(record(store, "답은 짧게"));
    const now = await made(record(store, "답은 길게", { replaces: old.id }));
    const again = await made(record(store, "답은 짧게"));
    const before = await store.read();
    await refused(store.change({ kind: "undo", id: now.id, rev: now.rev }), new RegExp(`이미 있습니다.*${again.id}.*「답은 짧게」`));
    assert.deepEqual(await store.read(), before);
  });
  it("an entry is not edited, nor a candidate, to the text of another in the same category and project", async () => {
    const store = createMemoryStore(newFile());
    await made(record(store, "답은 짧게"));
    for (const status of ["active", "pending"] as const) {
      const other = await made(record(store, `${status}`, { status }));
      const edit = (category: "dev" | "art") => store.change({ kind: "edit", id: other.id, rev: other.rev, text: "답은 짧게", category, project: null });
      await refused(edit("dev"), /이미 있습니다/);
      if (status === "active") await made(edit("art"));
    }
    assert.deepEqual(await active(store), ["답은 짧게", "답은 짧게"]);
  });
});

describe("the scope of a replacement", () => {
  it("a record does not take the place of an entry for another category or project, not even as a candidate", async () => {
    const store = createMemoryStore(newFile());
    const old = await made(record(store, "답은 짧게", { category: "common" }));
    const candidate = await made(record(store, "답은 길게", { category: "common", status: "pending", replaces: old.id }));
    const before = await store.read();
    for (const status of ["active", "pending"] as const) {
      for (const replaces of [old.id, candidate.id]) {
        for (const scope of [{ category: "dev" as const }, { category: "common" as const, project: "z:/work/shop/.git" }]) {
          await refused(record(store, "답은 세 줄로", { status, replaces, ...scope }), /`replaces`/);
        }
      }
    }
    assert.deepEqual(await store.read(), before);
  });
  it("a candidate that replaces nothing may be recorded again for another category, and the user may change any scope", async () => {
    const store = createMemoryStore(newFile());
    const candidate = await made(record(store, "답은 짧게", { category: "common", status: "pending" }));
    const now = await made(record(store, "답은 짧게", { replaces: candidate.id }));
    assert.deepEqual([now.id, now.category], [candidate.id, "dev"]);
    await made(store.change({ kind: "edit", id: now.id, rev: now.rev, text: now.text, category: "common", project: "p" }));
  });
  it("an approval leaves an entry alone that the user gave another scope since: the candidate stands beside it, and waits again after an undo", async () => {
    const store = createMemoryStore(newFile());
    const old = await made(record(store, "답은 짧게"));
    const candidate = await made(record(store, "답은 길게", { status: "pending", replaces: old.id }));
    const wider = await made(store.change({ kind: "edit", id: old.id, rev: old.rev, text: old.text, category: "common", project: null }));
    const approved = await made(store.change({ kind: "approve", id: candidate.id, rev: candidate.rev }));
    assert.deepEqual([approved.id, approved.category], [candidate.id, "dev"]);
    assert.deepEqual(await store.read(), [wider, approved]);
    const back = await made(store.change({ kind: "undo", id: approved.id, rev: approved.rev }));
    assert.deepEqual([back.status, back.replaces], ["pending", old.id]);
  });
  it("words found for a candidate whose entry the user gave another scope leave that entry alone", async () => {
    const store = createMemoryStore(newFile());
    const old = await made(record(store, "답은 짧게"));
    const candidate = await made(record(store, "답은 길게", { status: "pending", replaces: old.id }));
    await made(store.change({ kind: "edit", id: old.id, rev: old.rev, text: old.text, category: "common", project: null }));
    assert.equal((await made(record(store, "답은 길게"))).id, candidate.id);
    assert.deepEqual(await active(store), ["답은 짧게", "답은 길게"]);
  });
});

describe("what a session may be given at most", () => {
  const long = (index: number) => `${index} `.padEnd(300, "가");
  /** Full for development in project p: some entries from everywhere, some of p alone. */
  async function full() {
    const store = createMemoryStore(newFile());
    for (let index = 0; index < 4; index += 1) await made(record(store, long(index), { category: "common" }));
    for (let index = 4; index < 8; index += 1) await made(record(store, long(index), { project: "z:/work/shop/.git" }));
    assert.ok(sessionSize(await store.read(), "dev", "z:/work/shop/.git") <= SESSION_MAX);
    return store;
  }
  it("a save past it is refused, names what is full and changes nothing", async () => {
    const store = await full();
    const before = await store.read();
    for (const rest of [{ project: "z:/work/shop/.git" }, { project: null }, { category: "common" as const }]) {
      await refused(record(store, long(9), rest), /개발 역할, shop 프로젝트.*3,000자/);
    }
    await refused(store.change({ kind: "add", text: long(9), category: "dev", project: null }), /가득/);
    assert.deepEqual(await store.read(), before);
    // Another category, or another project, still has room.
    await made(record(store, long(9), { category: "art" }));
    await made(record(store, long(9), { project: "z:/work/other/.git" }));
  });
  it("a candidate may be kept, but not approved past it", async () => {
    const store = await full();
    const candidate = await made(record(store, long(9), { status: "pending" }));
    await refused(store.change({ kind: "approve", id: candidate.id, rev: candidate.rev }), /가득/);
    const [first] = await store.read();
    await store.change({ kind: "delete", id: first.id, rev: first.rev });
    await made(store.change({ kind: "approve", id: candidate.id, rev: candidate.rev }));
  });
  it("an entry of a file that is too full already can still be shortened", async () => {
    const file = newFile();
    mkdirSync(path.dirname(file), { recursive: true });
    const entries = Array.from({ length: 12 }, (_, index) => ({ id: `e${index}`, rev: 1, ...state(long(index)) }));
    writeFileSync(file, JSON.stringify({ version: 1, entries }));
    const store = createMemoryStore(file);
    await made(store.change({ kind: "edit", id: "e0", rev: 1, text: "짧게", category: "dev", project: null }));
    await refused(store.change({ kind: "edit", id: "e0", rev: 2, text: long(0), category: "dev", project: null }), /가득/);
  });
});

describe("the memory file", () => {
  it("no file is an empty memory, and reading makes none", async () => {
    const file = newFile();
    assert.deepEqual(await createMemoryStore(file).read(), []);
    assert.equal(existsSync(path.dirname(file)), false);
  });
  it("one that is broken or of another version is neither read as empty nor written over", async () => {
    for (const text of ["{ broken", "", "[]", '{"version":2,"entries":[]}', '{"version":1,"entries":[{"id":"x"}]}', '{"version":1,"entries":[],"more":1}']) {
      const file = newFile();
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
      const store = createMemoryStore(file);
      await assert.rejects(store.read(), /기억 파일이 깨졌거나/, text);
      await assert.rejects(record(store, "답은 짧게"), /기억 파일이 깨졌거나/);
      assert.equal(readFileSync(file, "utf8"), text);
      assert.deepEqual(readdirSync(path.dirname(file)), ["memory.json"]);
    }
  });
  it("changes made at once are all kept, and one that fails does not stop the next", async () => {
    const store = createMemoryStore(newFile());
    let told = 0;
    store.subscribe(() => (told += 1));
    const results = await Promise.all([record(store, "하나"), record(store, "x", { replaces: "nobody" }), record(store, "둘"), record(store, "셋")]);
    assert.deepEqual(results.map(({ status }) => status), ["done", "refused", "done", "done"]);
    assert.deepEqual((await store.read()).map(({ text }) => text), ["하나", "둘", "셋"]);
    assert.equal(told, 3);
  });
  it("a file held open by another process is tried again, and given up without a trace", async () => {
    const busy = (times: number) => async (from: any, to: any) => {
      if (times-- > 0) throw Object.assign(new Error("held"), { code: "EPERM" });
      return rename(from, to);
    };
    await made(record(createMemoryStore(newFile(), busy(2)), "하나"));
    const file = newFile();
    await assert.rejects(record(createMemoryStore(file, busy(99)), "하나"), /저장하지 못했습니다: held/);
    assert.deepEqual(readdirSync(path.dirname(file)), []);
  });
});

describe("the project of a folder", () => {
  it("is the same for the main folder, a folder in it and a linked worktree; none outside a repository", async () => {
    const main = path.join(root, "Shop");
    const worktree = path.join(root, "Shop_Slot1");
    const linked = path.join(main, ".git", "worktrees", "Shop_Slot1");
    mkdirSync(linked, { recursive: true });
    mkdirSync(path.join(main, "src", "deep"), { recursive: true });
    mkdirSync(worktree);
    writeFileSync(path.join(worktree, ".git"), `gitdir: ${linked.replaceAll("\\", "/")}\n`);
    writeFileSync(path.join(linked, "commondir"), "../..\n");
    const key = await projectKey(main);
    assert.match(key ?? "", /\/shop\/\.git$/i);
    assert.doesNotMatch(key ?? "", /\\/);
    assert.equal(await projectKey(path.join(main, "src", "deep")), key);
    assert.equal(await projectKey(worktree), key);
    if (process.platform === "win32") assert.equal(await projectKey(main.toUpperCase()), key);
    const outside = path.join(root, "nowhere");
    mkdirSync(outside);
    assert.equal(await projectKey(outside), null);
  });
  it("a .git file nobody can follow is an error, not \"no project\"", async () => {
    const broken = path.join(root, "broken");
    mkdirSync(broken);
    writeFileSync(path.join(broken, ".git"), "?");
    await assert.rejects(projectKey(broken), /names no git folder/);
  });
});
