// What one change does to the entries. Pure: the store reads before it and writes after it.

import {
  canUndo,
  type MemoryEntry,
  type MemoryState,
  overfilled,
  projectName,
  SESSION_MAX,
  type UserChange,
} from "../../shared/memory.ts";
import { CATEGORY_LABEL } from "../../shared/session-category.ts";

/** What the tool asks for; `replaces` may name an entry of any status. */
export type RecordChange = { kind: "record" } & MemoryState;
export type MemoryChange = UserChange | RecordChange;

export type ChangeResult =
  /** `entry`: what the change led to, null when that is no entry any more. */
  | { status: "done"; entry: MemoryEntry | null }
  /** Nothing changed. `entry`: the one asked for as it is now, null when it is not there. */
  | { status: "refused"; reason: string; entry: MemoryEntry | null };

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const stateOf = ({ id: _id, rev: _rev, previous: _previous, ...state }: MemoryEntry): MemoryState => state;

/**
 * Puts a state in the place of an entry, or at the end as a new one. An active state put on a candidate that was to
 * replace another entry goes there, and the candidate is gone.
 */
function put(entries: readonly MemoryEntry[], state: MemoryState, target: MemoryEntry | undefined, newId: () => string) {
  const active = state.status === "active";
  const replaced = active && target?.replaces ? entries.find(({ id }) => id === target.replaces) : undefined;
  const place = replaced ?? target;
  const { replaces, ...plain } = state;
  const kept: MemoryState = active || replaces === undefined ? plain : state;
  if (!place) {
    const entry: MemoryEntry = { id: newId(), rev: 1, ...kept };
    return { entries: [...entries, entry], entry };
  }
  const entry: MemoryEntry = { id: place.id, rev: place.rev + 1, ...kept, previous: stateOf(place) };
  const others = replaced ? entries.filter(({ id }) => id !== target?.id) : entries;
  return { entries: others.map((other) => (other.id === place.id ? entry : other)), entry };
}

export function applyChange(
  before: readonly MemoryEntry[],
  change: MemoryChange,
  { now, newId }: { now: string; newId: () => string },
): { entries: readonly MemoryEntry[]; result: ChangeResult } {
  const current = "id" in change ? before.find(({ id }) => id === change.id) : undefined;
  const refuse = (reason: string) => ({ entries: before, result: { status: "refused" as const, reason, entry: current ?? null } });
  const done = (after: { entries: readonly MemoryEntry[]; entry: MemoryEntry | null }) => {
    const full = overfilled(before, after.entries);
    if (full) {
      const where = `${CATEGORY_LABEL[full.category]} 역할, ${full.project === null ? "모든 프로젝트" : `${projectName(full.project)} 프로젝트`}`;
      return refuse(
        `기억이 가득 찼습니다: 「${where}」 대화가 받는 기억이 ${full.size.toLocaleString("en")}자가 되어 한도 ${SESSION_MAX.toLocaleString("en")}자를 넘습니다. 기억 화면에서 지우거나 줄인 뒤 다시 해 주세요.`,
      );
    }
    return { entries: after.entries, result: { status: "done" as const, entry: after.entry } };
  };

  if (change.kind === "record" || change.kind === "add") {
    const { kind: _kind, ...asked } = change;
    const state: MemoryState = {
      ...("source" in asked ? asked : { ...asked, status: "active" as const, source: { kind: "manual" as const, at: now } }),
      text: oneLine(change.text),
    };
    if (!state.text) return refuse("기억할 내용이 비어 있습니다.");
    const target = state.replaces === undefined ? undefined : before.find(({ id }) => id === state.replaces);
    if (state.replaces !== undefined && !target) return refuse(`바꿀 기억 ${state.replaces}이(가) 없습니다.`);
    const same = before.find(
      (entry) =>
        entry.text === state.text &&
        entry.category === state.category &&
        entry.project === state.project &&
        (entry.status === "active" || state.status === "pending"),
    );
    if (same) return refuse(`같은 기억이 이미 있습니다 (${same.id}).`);
    // A candidate leaves an active entry as it is until the user approves it.
    if (state.status === "pending" && target?.status === "active") return done(put(before, state, undefined, newId));
    return done(put(before, { ...state, replaces: target?.replaces }, target, newId));
  }

  const stale = "이 기억은 그 사이에 바뀌었거나 지워졌습니다. 기억 화면에서 지금 상태를 확인해 주세요.";
  if (!current || current.rev !== change.rev) return refuse(stale);
  switch (change.kind) {
    case "approve":
      if (current.status !== "pending") return refuse("이미 승인된 기억입니다.");
      return done(put(before, { ...stateOf(current), status: "active" }, current, newId));
    case "edit": {
      const text = oneLine(change.text);
      if (!text) return refuse("기억할 내용이 비어 있습니다.");
      const { category, project } = change;
      return done(put(before, { ...stateOf(current), text, category, project, source: { ...current.source, kind: "manual", at: now } }, current, newId));
    }
    case "delete":
      return done({ entries: before.filter((entry) => entry !== current), entry: null });
    case "undo": {
      if (!canUndo(current)) return refuse("더 되돌릴 것이 없습니다.");
      if (!current.previous) return done({ entries: before.filter((entry) => entry !== current), entry: null });
      const entry: MemoryEntry = { id: current.id, rev: current.rev + 1, ...current.previous };
      return done({ entries: before.map((other) => (other === current ? entry : other)), entry });
    }
  }
}
