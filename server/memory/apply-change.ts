// What one change does to the entries. Pure: the store reads before it and writes after it.

import {
  canUndo,
  type MemoryEntry,
  type MemoryState,
  overfilled,
  projectName,
  replacedBy,
  sameScope,
  SESSION_MAX,
  type UserChange,
} from "../../shared/memory.ts";
import { CATEGORY_LABEL } from "../../shared/session-category.ts";

/** What the tool asks for; `replaces` may name an entry of any status. */
export type RecordChange = { kind: "record" } & MemoryState;
/** What `forget_instruction` asks for: remove an entry by ID when its text matches and it belongs to this project or everywhere. */
export type ForgetChange = { kind: "forget"; id: string; text: string; project: string | null };
export type MemoryChange = UserChange | RecordChange | ForgetChange;

export type ChangeResult =
  /** `entry`: what the change led to, null when that is no entry any more. `removed`: the entry removed by `forget`. */
  | { status: "done"; entry: MemoryEntry | null; removed?: MemoryEntry }
  /** Nothing changed. `entry`: the one asked for as it is now, null when it is not there. `correctable`: another `replaces`/`id`, or none, can be right. */
  | { status: "refused"; reason: string; entry: MemoryEntry | null; correctable?: true };

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const isSame = (a: MemoryState, b: MemoryState) => a.text === b.text && sameScope(a, b);
const alreadyThere = ({ id, text }: MemoryEntry) => `같은 기억이 이미 있습니다 (${id}): 「${text}」`;
const stateOf = ({ id: _id, rev: _rev, previous: _previous, ...state }: MemoryEntry): MemoryState => state;

/**
 * Puts a state in the place of an entry, or at the end as a new one. An active state put on a candidate that was to
 * replace another entry goes there, and the candidate is gone; but not where that would change what the other entry is for:
 * only the user's edit of an entry does that, or other sessions would lose it.
 */
function put(entries: readonly MemoryEntry[], state: MemoryState, target: MemoryEntry | undefined, newId: () => string) {
  const active = state.status === "active";
  const place = (active && replacedBy(entries, { ...state, replaces: target?.replaces })) || target;
  const { replaces, ...plain } = state;
  const kept: MemoryState = active || replaces === undefined ? plain : state;
  if (!place) {
    const entry: MemoryEntry = { id: newId(), rev: 1, ...kept };
    return { entries: [...entries, entry], entry };
  }
  const entry: MemoryEntry = { id: place.id, rev: place.rev + 1, ...kept, previous: stateOf(place) };
  const others = entries.filter(({ id }) => id === place.id || id !== target?.id);
  return { entries: others.map((other) => (other.id === place.id ? entry : other)), entry };
}

export function applyChange(
  before: readonly MemoryEntry[],
  change: MemoryChange,
  { now, newId }: { now: string; newId: () => string },
): { entries: readonly MemoryEntry[]; result: ChangeResult } {
  const current = "id" in change ? before.find(({ id }) => id === change.id) : undefined;
  const refuse = (reason: string, more: { correctable?: true } = {}) => ({
    entries: before,
    result: { status: "refused" as const, reason, entry: current ?? null, ...more },
  });
  // Every change passes here, so that no instruction is there twice: a candidate that says what now holds asks for nothing any more.
  const done = ({ entries, entry }: { entries: readonly MemoryEntry[]; entry: MemoryEntry | null }) => {
    const twins = entry ? entries.filter((other) => other.id !== entry.id && isSame(other, entry)) : [];
    const kept = twins.find(({ status }) => status === "active" || entry?.status === "pending");
    if (kept) return refuse(alreadyThere(kept));
    // Dropped, such a candidate would leave the entry it is to replace standing beside its opposite. Whatever settles the
    // candidate itself (an approval, a record put on it) took its place before this, so it is no twin here.
    for (const twin of twins) {
      const old = replacedBy(entries, twin);
      if (old && old.id !== entry?.id) return refuse(`「${twin.text}」은(는) 「${old.text}」 대신 들어갈 후보로 이미 기다리고 있습니다 (${twin.id}). 이 변경 대신 그 후보를 승인해 주세요.`);
    }
    const after = entries.filter((other) => !twins.includes(other));
    const full = overfilled(before, after);
    if (full) {
      const where = `${CATEGORY_LABEL[full.category]} 역할, ${full.project === null ? "모든 프로젝트" : `${projectName(full.project)} 프로젝트`}`;
      return refuse(
        `기억이 가득 찼습니다: 「${where}」 대화가 받는 기억이 ${full.size.toLocaleString("en")}자가 되어 한도 ${SESSION_MAX.toLocaleString("en")}자를 넘습니다. 기억 화면에서 지우거나 줄인 뒤 다시 해 주세요.`,
      );
    }
    return { entries: after, result: { status: "done" as const, entry } };
  };

  if (change.kind === "record" || change.kind === "add") {
    const { kind: _kind, ...asked } = change;
    const state: MemoryState = {
      ...("source" in asked ? asked : { ...asked, status: "active" as const, source: { kind: "manual" as const, at: now } }),
      text: oneLine(change.text),
    };
    if (!state.text) return refuse("기억할 내용이 비어 있습니다.");
    const named = state.replaces === undefined ? undefined : before.find(({ id }) => id === state.replaces);
    if (state.replaces !== undefined && !named) return refuse(`바꿀 기억 ${state.replaces}이(가) 없습니다.`, { correctable: true });
    const same = before.find((entry) => isSame(entry, state));
    if (same && (same.status === "active" || state.status === "pending")) return refuse(alreadyThere(same));
    // The words of a candidate, now found in the chat, settle it, also when the agent does not name it.
    const target = named ?? (change.kind === "record" ? same : undefined);
    const meant = named && (before.find(({ id }) => id === named.replaces) ?? named);
    if (meant?.status === "active" && !sameScope(meant, state)) {
      const where = `${meant.category}, ${meant.project === null ? "every project" : projectName(meant.project)}`;
      return refuse(`${meant.id} is for other work (${where}). Record a new entry, without \`replaces\`.`, { correctable: true });
    }
    // A candidate leaves an active entry as it is until the user approves it.
    if (state.status === "pending" && target?.status === "active") return done(put(before, state, undefined, newId));
    return done(put(before, { ...state, replaces: target?.replaces }, target, newId));
  }

  if (change.kind === "forget") {
    if (!current) return refuse(`지울 기억 ${change.id}이(가) 없습니다.`, { correctable: true });
    if (current.project !== null && current.project !== change.project) {
      return refuse(
        `${current.id} is for another project (${projectName(current.project)}). Remove it from that project's chat or on the memory screen.`,
      );
    }
    if (oneLine(change.text) !== current.text) {
      return refuse(`${current.id}의 내용이 그 사이에 바뀌었습니다. 현재 내용: 「${current.text}」`, { correctable: true });
    }
    const res = done({ entries: before.filter((entry) => entry !== current), entry: null });
    return res.result.status === "done"
      ? { entries: res.entries, result: { ...res.result, removed: current } }
      : res;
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
