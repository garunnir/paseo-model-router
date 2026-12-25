import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MemoryEntry } from "../../shared/memory.ts";
import { originText, rowView, scopeText, shownEntries } from "./memory-text.ts";

const SHOP = "z:/work/shop/.git";
const source = { kind: "said", quote: "앞으로 짧게", messageId: "msg_1_a", at: "2026-12-23T12:00:00.000Z" } as const;
const entry = (rest: Partial<MemoryEntry> = {}): MemoryEntry => ({
  id: "a1", rev: 1, text: "답은 짧게", category: "dev", project: SHOP, status: "active", source, ...rest,
});
const { id: _id, rev: _rev, ...previous } = entry({ text: "답은 길게" });

describe("an entry in words", () => {
  it("shows its scope", () => {
    assert.equal(scopeText(entry()), "개발 · shop");
    assert.equal(scopeText(entry({ category: "common", project: null })), "모든 역할 · 모든 프로젝트");
  });
  it("shows where it came from, and never a quote that was not found as the user's words", () => {
    assert.equal(originText(source), "직접 한 말 · 내가 쓴 말 「앞으로 짧게」 · 2026-12-23");
    assert.equal(originText({ ...source, kind: "inferred", messageId: undefined }), "에이전트가 짐작함 · 대화에서 찾지 못한 말 「앞으로 짧게」 · 2026-12-23");
    assert.equal(originText({ ...source, kind: "manual" }), "화면에서 고침 · 내가 쓴 말 「앞으로 짧게」 · 2026-12-23");
    assert.equal(originText({ kind: "manual", agentId: "a", at: source.at }), "화면에서 고침 · 2026-12-23");
    assert.equal(originText({ kind: "manual", at: source.at }), "화면에서 직접 씀 · 2026-12-23");
  });
});

it("the list has what waits for the user first, then the newest, and is filtered by category and project", () => {
  const at = (day: number) => ({ ...source, at: `2026-12-${day}T12:00:00.000Z` });
  const all = [entry({ id: "old", source: at(20) }), entry({ id: "new", source: at(22), project: null }), entry({ id: "asks", source: at(10), status: "pending", category: "common" })];
  const ids = (filter: Parameters<typeof shownEntries>[1]) => shownEntries(all, filter).map(({ id }) => id);
  assert.deepEqual(ids({ category: null, project: null }), ["asks", "new", "old"]);
  assert.deepEqual(ids({ category: "dev", project: null }), ["new", "old"]);
  assert.deepEqual(ids({ category: null, project: { key: null } }), ["new"]);
  assert.deepEqual(ids({ category: "dev", project: { key: SHOP } }), ["old"]);
});

describe("the row in a chat", () => {
  const view = (shown: MemoryEntry | null, replacing?: string) => {
    const { title, actions, detail } = rowView({ rowId: "r", text: "답은 짧게", entry: shown, replacing });
    return [title, actions.join(" "), detail];
  };
  it("offers to take back what holds, and to approve or drop a candidate", () => {
    assert.deepEqual(view(entry()), ["기억함", "undo", "개발 · shop"]);
    assert.deepEqual(view(entry({ rev: 2, previous })), ["기억함", "undo", "개발 · shop · 「답은 길게」 대신"]);
    const inferred = { ...source, kind: "inferred" } as const;
    assert.deepEqual(view(entry({ status: "pending", source: inferred }), "답은 길게"), ["기억 후보", "approve delete", "개발 · shop · 에이전트가 짐작함 · 승인하면 「답은 길게」 대신"]);
    assert.match(view(entry({ status: "pending", source: { ...inferred, messageId: undefined } }))[2], /찾지 못함/);
  });
  it("offers nothing after a press that saw an older state, and says where to go", () => {
    for (const shown of [entry({ rev: 2, previous }), entry({ status: "pending" })]) {
      const { actions, detail } = rowView({ rowId: "r", text: "답은 짧게", entry: shown, stale: true });
      assert.deepEqual(actions, []);
      assert.match(detail, /기억 화면/);
    }
  });
  it("offers nothing for an entry that is gone, nor a second undo", () => {
    assert.deepEqual(view(null), ["지금은 없는 기억", "", ""]);
    assert.deepEqual(view(entry({ rev: 3 })), ["되돌림, 지금 기억", "", "개발 · shop"]);
  });
  it("offers undo with scope and quote when forget_instruction removed an entry", () => {
    const removed = rowView({
      rowId: "r",
      text: "답은 짧게",
      entry: null,
      removed: { category: "dev", project: SHOP, quote: "상시지시 지워줘" },
    });
    assert.deepEqual(removed, {
      title: "기억 지움",
      text: "답은 짧게",
      detail: "개발 · shop · 내가 쓴 말 「상시지시 지워줘」",
      actions: ["undo"],
    });
  });
});
