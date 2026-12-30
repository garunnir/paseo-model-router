// The answers to other plugins, which used to load `pas-pick.ts` by themselves: that ran their copy of the router's code.

import type { PluginServerContext } from "@getpaseo/plugin/server";
import { pickAssistantRpc, pickCandidatesRpc, pickDraftRpc, pickFallbackRpc, pickReviewerRpc, readUsageRpc } from "../shared/contracts.ts";
import { outside } from "./outside.ts";
import { pasPickAssistant, pasPickFallback, pasPickReviewer, pickDraft, readPasCandidates } from "./pas-pick.ts";
import type { SharedUsage } from "./usage/shared-usage.ts";

export function answerPlugins(server: PluginServerContext, shared: SharedUsage): void {
  const home = outside().paseoHome;
  type Paseo = Parameters<SharedUsage["read"]>[0];
  const usageFor = (paseo: Paseo, refresh?: boolean) => ({ usage: shared.read(paseo, { refresh }).then(({ usage }) => usage) });

  server.handle(pickAssistantRpc, ({ refresh }, { paseo }) => pasPickAssistant(paseo, home, usageFor(paseo, refresh)));
  server.handle(pickReviewerRpc, async ({ reviewOf, refresh }, { paseo }) =>
    (await pasPickReviewer(paseo, home, reviewOf, usageFor(paseo, refresh))) ?? { launch: null, independent: false });
  server.handle(pickFallbackRpc, async ({ refresh, ...work }, { paseo }) => ({ launch: await pasPickFallback(paseo, home, work, usageFor(paseo, refresh)) }));
  server.handle(pickCandidatesRpc, async ({ refresh }, { paseo }) => ({ candidates: await readPasCandidates(paseo, home, usageFor(paseo, refresh)) }));
  server.handle(pickDraftRpc, ({ refresh }, { paseo }) => pickDraft(paseo, home, usageFor(paseo, refresh)));
  server.handle(readUsageRpc, async ({ refresh }, { paseo }) => {
    const { usage, refreshed } = await shared.read(paseo, { refresh });
    return { refreshed, providers: usage };
  });
}
