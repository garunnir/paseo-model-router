// What a session's work is, and who the session answers to. Read by the server (what a session is given, where it moves)
// and by the screens (what the composer shows), so both say the same.

import { type Category, CategorySchema } from "./policy.ts";

/** What the user reads for a category. */
export const CATEGORY_LABEL: Record<Category, string> = { dev: "개발", art: "아트", writing: "글쓰기", orche: "오케스트레이터" };

/**
 * As metadata: the user's own choice in the composer. As a label: what the agent that created this one said, because
 * `create_agent` takes labels and no metadata.
 */
export const CATEGORY_KEY = "model-router.category";

/** Label: who the session answers to, as said by the agent that created it. */
export const ORIGIN_LABEL = "model-router.origin";
/** `root` = a chat the user talks in; `delegated` = it reports to another agent. */
export type Origin = "root" | "delegated";
/** Label, "true" on a delegated session that only reads and never implements. Beside the origin, not a value of it: others read that too. */
export const READ_ONLY_LABEL = "model-router.readOnly";

const READER_LABEL = "model-router.reader";

/** Queue workers carry this label (session-queue runner). */
export const QUEUE_WORKER_LABEL = "sq.run";
/** Label: the work a session is on, named as the queue names its branches. Its page then takes the place of the workspace's. */
export const WORK_LABEL = "model-router.work";
/** Paseo puts it on every agent another agent created, unless that one was created `detached`. */
const PARENT_LABEL = "paseo.parent-agent-id";

export type Audience = "none" | "queue" | "helper" | "reviewer" | "reader" | "delegated" | "root";

/** The part of an open request and of an agent's record that tells what the session is. */
export interface SessionFacts {
  purpose?: "interactive" | "history";
  /** null = in no workspace, as an open request says it; left out = not known, which tells nothing (an agent's record). */
  workspaceId?: string | null;
  background?: boolean;
  labels?: Readonly<Record<string, string>>;
  metadata?: Readonly<Record<string, unknown>>;
}

/**
 * none = opened to read its history, or run by Paseo for itself (it names a branch, writes a commit message): Paseo marks
 * those in no way a plugin sees, but every chat has a workspace from its first opening on. helper = hidden from the user.
 * reviewer and reader = delegated to review or investigate, respectively.
 */
export function sessionAudience({ purpose, workspaceId, background, labels = {} }: SessionFacts): Audience {
  if (purpose === "history") return "none";
  if (labels[QUEUE_WORKER_LABEL]) return "queue";
  if (workspaceId === null) return "none";
  if (background) return "helper";
  const origin = labels[ORIGIN_LABEL];
  if (origin === "root" || (origin !== "delegated" && !labels[PARENT_LABEL])) return "root";
  if (!labeledReadOnly({ labels })) return "delegated";
  return labels[READER_LABEL] === "true" ? "reader" : "reviewer";
}

/** What the user reads for each of them. */
export const AUDIENCE_LABEL: Record<Audience, string> = {
  root: "내 채팅",
  delegated: "일 받은 에이전트",
  reviewer: "읽기 전용 검토자",
  reader: "읽기 전용 조사자",
  helper: "숨은 조수",
  queue: "큐 워커",
  none: "Paseo 자체",
};

/** The plainest session of a kind, for whoever asks what the kind is given. `none` = one Paseo runs for itself, not a history open. */
export function sessionOf(audience: Audience, category: Category): SessionFacts {
  const readOnly = audience === "reviewer" || audience === "reader";
  const origin: Origin = audience === "delegated" || readOnly ? "delegated" : "root";
  return {
    purpose: "interactive",
    workspaceId: audience === "none" ? null : "any",
    background: audience === "helper",
    labels: {
      [CATEGORY_KEY]: category,
      [ORIGIN_LABEL]: origin,
      ...(audience === "queue" ? { [QUEUE_WORKER_LABEL]: "any" } : {}),
      ...(audience === "reader" ? { [READER_LABEL]: "true" } : {}),
      ...(readOnly ? { [READ_ONLY_LABEL]: "true" } : {}),
    },
    metadata: {},
  };
}

/** The workspace whose page this session may use. Audience only matters for the default category. */
export function pageWorkspace(session: SessionFacts): string | null {
  return session.purpose !== "history" && session.workspaceId && sessionCategory(session) === "orche" ? session.workspaceId : null;
}

/** The queue's sessions run unattended: nobody is there to raise a mode, and the runner denies whatever they ask. */
export const canBeHeld = (session: SessionFacts): boolean => sessionAudience(session) !== "queue";

export const labeledReadOnly = ({ labels }: SessionFacts): boolean => labels?.[READ_ONLY_LABEL] === "true";

const asCategory = (value: unknown): Category | null => CategorySchema.safeParse(value).data ?? null;

/** The category the user picked for the session, null when they picked none. */
export const chosenCategory = (metadata: SessionFacts["metadata"]): Category | null => asCategory(metadata?.[CATEGORY_KEY]);

/** The user's choice, else what its creator said, else development for work handed out (`pick_model`'s default) and `orche` for the user's chat. */
export function sessionCategory(session: SessionFacts): Category {
  const said = chosenCategory(session.metadata) ?? asCategory(session.labels?.[CATEGORY_KEY]);
  if (said) return said;
  const audience = sessionAudience(session);
  return audience === "root" || audience === "none" ? "orche" : "dev";
}

interface AgentActivity {
  status: string;
  backgroundWork?: { count: number; runningCount?: number };
  /** All the agent waits for, its own background work included. The daemon gives it; the client's types do not name it yet. */
  waitingOn?: number;
}

const ownWork = ({ backgroundWork }: Pick<AgentActivity, "backgroundWork">) => backgroundWork?.runningCount ?? backgroundWork?.count ?? 0;

/**
 * Work of the agent that a reopening would end. The daemon counts heartbeats in `count` but not in `runningCount`, which it
 * gives only when the two differ; all that the agent's own process runs is in both.
 */
export const hasBackgroundWork = (agent: Pick<AgentActivity, "backgroundWork">): boolean => ownWork(agent) > 0;

/** Whether agents it handed work to are still at it and will report back. */
export const waitsForAgents = (agent: Pick<AgentActivity, "backgroundWork" | "waitingOn">): boolean => (agent.waitingOn ?? 0) > ownWork(agent);

export const isWorking = ({ status }: Pick<AgentActivity, "status">): boolean => status === "running" || status === "initializing";

/** Whether the composer offers another category; the server asks again, with more to go by (`set-category.ts`). */
export const atRest = (agent: AgentActivity): boolean => !isWorking(agent) && !hasBackgroundWork(agent);

/** The labels an agent created for this pick is to carry. `orche` primary is a new tab for the user; all else reports back. */
export function delegationLabels(category: Category, role: string, readOnly: boolean): Record<string, string> {
  const origin: Origin = category === "orche" && role === "primary" ? "root" : "delegated";
  return {
    [CATEGORY_KEY]: category,
    [ORIGIN_LABEL]: origin,
    ...(readOnly && origin === "delegated" ? { [READ_ONLY_LABEL]: "true" } : {}),
    ...(role === "reader" ? { [READER_LABEL]: "true" } : {}),
  };
}
