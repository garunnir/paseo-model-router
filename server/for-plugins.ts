// The answers to other plugins, which used to load `pas-pick.ts` by themselves: that ran their copy of the router's code.

import type { PluginServerContext } from "@getpaseo/plugin/server";
import { pickAssistantRpc, pickCandidatesRpc, pickDraftRpc, pickFallbackRpc, pickReviewerRpc, readUsageRpc } from "../shared/contracts.ts";
import { outside } from "./outside.ts";
import { findFallback, findReviewer, pasPickAssistant, pickDraft, readPasCandidates } from "./pas-pick.ts";
import type { NormalizedUsageProvider } from "../shared/usage.ts";
import type { SharedUsage } from "./usage/shared-usage.ts";

export function answerPlugins(server: PluginServerContext, shared: SharedUsage): void {
  const home = outside().paseoHome;
  type Paseo = Parameters<SharedUsage["read"]>[0];
  const usageFor = (paseo: Paseo, refresh?: boolean) => ({ usage: shared.read(paseo, { refresh }).then(({ usage }) => usage) });
  /** For a pick, which the quota decides. Who reads the candidates decides on it by itself and says when to ask anew. */
  const forPick = (paseo: Paseo, refresh?: boolean) => ({ ...usageFor(paseo, refresh), ...(refresh ? {} : { heldBack: (known: NormalizedUsageProvider[]) => shared.forHeldBack(paseo, known) }) });

  server.handle(pickAssistantRpc, ({ refresh }, { paseo }) => pasPickAssistant(paseo, home, forPick(paseo, refresh)));
  server.handle(pickReviewerRpc, ({ reviewOf, refresh }, { paseo }) => findReviewer(paseo, home, reviewOf, forPick(paseo, refresh)));
  server.handle(pickFallbackRpc, ({ refresh, ...work }, { paseo }) => findFallback(paseo, home, work, forPick(paseo, refresh)));
  server.handle(pickCandidatesRpc, async ({ refresh }, { paseo }) => ({ candidates: await readPasCandidates(paseo, home, usageFor(paseo, refresh)) }));
  server.handle(pickDraftRpc, ({ refresh }, { paseo }) => pickDraft(paseo, home, forPick(paseo, refresh)));
  server.handle(readUsageRpc, async ({ refresh }, { paseo }) => {
    const { usage, refreshed } = await shared.read(paseo, { refresh });
    return { refreshed, providers: usage };
  });
}
