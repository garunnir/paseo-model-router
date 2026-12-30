// The user gives a chat another category. What a session is told is fixed when it opens, so an open one is reopened;
// that would cut a running turn short, so only a chat at rest is changed.

import type { PaseoApi } from "@getpaseo/client";
import type { output } from "zod";
import type { setCategoryRpc } from "../../shared/contracts.ts";
import type { Category } from "../../shared/policy.ts";
import { CATEGORY_KEY, hasBackgroundWork, isWorking, sessionAudience, sessionCategory } from "../../shared/session-category.ts";

type Agent = NonNullable<Awaited<ReturnType<ReturnType<PaseoApi["agents"]["ref"]>["refresh"]>>>["agent"];

/** Why the chat cannot be reopened now, null when it can. */
function refusal(agent: Agent | null): string | null {
  if (!agent || agent.archivedAt) return "보관되었거나 없는 대화입니다.";
  if (agent.labels?.pas === "main") return "상주 비서는 오케스트레이터 역할로 고정됩니다.";
  if (sessionAudience(agent) === "queue") return "연속 세션이 돌리는 대화라 역할을 바꿀 수 없습니다.";
  if (isWorking(agent) || agent.activeTurn) {
    return "작업 중에는 역할을 바꿀 수 없습니다. 답이 끝난 뒤 다시 골라 주세요.";
  }
  if (agent.pendingPermissions.length > 0) return "권한 요청에 먼저 답한 뒤 역할을 바꿔 주세요.";
  // Not seen here: a subagent the provider itself runs, which a reopening ends too. No field of the record tells of it, and
  // the daemon's list of them can hold one as running for good.
  if (hasBackgroundWork(agent)) return "백그라운드 작업이 끝난 뒤 역할을 바꿔 주세요.";
  return null;
}

export async function setCategory(
  paseo: PaseoApi,
  agentId: string,
  category: Category,
): Promise<output<typeof setCategoryRpc.output>> {
  const ref = paseo.agents.ref(agentId);
  const read = async () => (await ref.refresh())?.agent ?? null;
  const before = await read();
  const refused = refusal(before);
  if (refused || !before) return { status: "refused", reason: refused ?? "" };
  if (sessionCategory(before) === category) return { status: "set" };

  const undo = () => ref.setMetadata({ [CATEGORY_KEY]: before.metadata?.[CATEGORY_KEY] ?? null });
  await ref.setMetadata({ [CATEGORY_KEY]: category });
  try {
    // Asked again after the write: a turn may have started, and reopening would interrupt it.
    const now = await read();
    const late = refusal(now);
    if (late) {
      await undo();
      return { status: "refused", reason: late };
    }
    // A closed session opens with the new category by itself at its next prompt.
    if (now?.status !== "closed") await ref.reload();
  } catch (err) {
    await undo();
    throw new Error(`역할을 바꾸지 못했습니다. ${err instanceof Error ? err.message : String(err)}`);
  }
  return { status: "set" };
}
