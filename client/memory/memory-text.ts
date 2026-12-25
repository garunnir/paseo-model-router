// How the user reads an entry of the standing memory, on the screen and in a chat.

import { canUndo, type MemoryCategory, type MemoryEntry, type MemoryRow, projectName } from "../../shared/memory.ts";
import { CATEGORY_LABEL } from "../../shared/session-category.ts";

export const MEMORY_CATEGORY_LABEL: Record<MemoryCategory, string> = { ...CATEGORY_LABEL, common: "모든 역할" };
export const projectLabel = (project: string | null): string => (project === null ? "모든 프로젝트" : projectName(project));

/** "개발 · shop": the sessions an entry is for. */
export const scopeText = ({ category, project }: Pick<MemoryEntry, "category" | "project">): string =>
  `${MEMORY_CATEGORY_LABEL[category]} · ${projectLabel(project)}`;

const ORIGIN = { said: "직접 한 말", inferred: "에이전트가 짐작함", manual: "화면에서 직접 씀" } as const;

function dayOf(at: string): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}

/** Where an entry came from. A quote nobody found in the chat is never shown as the user's words. */
export function originText({ kind, quote, agentId, messageId, at }: MemoryEntry["source"]): string {
  const origin = kind === "manual" && (quote || agentId) ? "화면에서 고침" : ORIGIN[kind];
  const words = quote ? `${messageId ? "내가 쓴 말" : "대화에서 찾지 못한 말"} 「${quote}」` : "";
  return [origin, words, dayOf(at)].filter(Boolean).join(" · ");
}

/** null = not filtered by it. The project is wrapped, as null is itself one: every project. */
export interface MemoryFilter {
  category: MemoryCategory | null;
  project: { key: string | null } | null;
}

/** What waits for the user first, then the newest. */
export function shownEntries(entries: readonly MemoryEntry[], { category, project }: MemoryFilter): MemoryEntry[] {
  return entries
    .filter((entry) => (category === null || entry.category === category) && (project === null || entry.project === project.key))
    .sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending") || b.source.at.localeCompare(a.source.at));
}

export interface RowView {
  title: string;
  text: string;
  detail: string;
  actions: ("approve" | "delete" | "undo")[];
}

/** The row in a chat, as things were when it was last shown. */
export function rowView(row: MemoryRow): RowView {
  const view = currentView(row);
  if (!row.stale || view.actions.length === 0) return view;
  return { ...view, detail: `${view.detail} · 그 사이에 바뀜, 기억 화면에서 고칠 수 있음`, actions: [] };
}

function currentView({ entry, text, replacing, removed }: MemoryRow): RowView {
  if (!entry) {
    if (removed) {
      const detail = [scopeText(removed), ...(removed.quote ? [`내가 쓴 말 「${removed.quote}」`] : [])].join(" · ");
      return { title: "기억 지움", text, detail, actions: ["undo"] };
    }
    return { title: "지금은 없는 기억", text, detail: "", actions: [] };
  }
  const scope = scopeText(entry);
  if (entry.status === "pending") {
    const reason = entry.source.quote && !entry.source.messageId ? "내가 쓴 말에서 찾지 못함" : "에이전트가 짐작함";
    const detail = [scope, reason, ...(replacing ? [`승인하면 「${replacing}」 대신`] : [])].join(" · ");
    return { title: "기억 후보", text: entry.text, detail, actions: ["approve", "delete"] };
  }
  if (!canUndo(entry)) return { title: "되돌림, 지금 기억", text: entry.text, detail: scope, actions: [] };
  const old = entry.previous?.status === "active" && entry.previous.text !== entry.text ? [`「${entry.previous.text}」 대신`] : [];
  return { title: "기억함", text: entry.text, detail: [scope, ...old].join(" · "), actions: ["undo"] };
}
