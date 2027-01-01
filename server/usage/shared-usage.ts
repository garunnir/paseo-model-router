// One reading of the usage for everybody who only shows it or asks from another plugin. What moves a chat or mobilizes a pool
// reads anew (`fetchDaemonState`).

import type { PaseoApi } from "@getpaseo/client";
import type { NormalizedUsageProvider } from "../../shared/usage.ts";
import { readUsage, type UsageReading } from "../paseo/daemon-state.ts";

const KEEP_MS = 10_000;
/** A reading older than this is not believed when it keeps a model from work. */
export const HELD_BACK_MS = 60_000;
/** A pick waits no longer for it. The providers go on being asked, for the next one. */
const WAIT_MS = 10_000;

export interface SharedUsage {
  /** Rejects when no usage can be read. `refresh` = have the providers asked anew; `live` = not the kept reading, though one under way will do. */
  read(paseo: PaseoApi, asked?: { refresh?: boolean; live?: boolean }): Promise<UsageReading>;
  /** What the providers say now, for a pick that an old reading keeps somebody from (`routing/held-back.ts`). They are asked once a minute at most.
   * Of each provider the newest is given, `known` or what it says now: another reading may have come after the last asking. */
  forHeldBack(paseo: PaseoApi, known: readonly NormalizedUsageProvider[]): Promise<NormalizedUsageProvider[]>;
}

/** Of each provider the reports that were read last; `asked` where nobody says when. A provider can have several, one per account. */
function newestOf(known: readonly NormalizedUsageProvider[], asked: readonly NormalizedUsageProvider[]): NormalizedUsageProvider[] {
  const of = (reports: readonly NormalizedUsageProvider[], id: string) => reports.filter(({ providerId }) => providerId === id);
  const readAt = (reports: readonly NormalizedUsageProvider[]) => Math.max(0, ...reports.map(({ fetchedAt }) => Date.parse(fetchedAt ?? "") || 0));
  return [...new Set([...known, ...asked].map(({ providerId }) => providerId))].flatMap((id) => {
    const [before, now] = [of(known, id), of(asked, id)];
    return now.length > 0 && readAt(now) >= readAt(before) ? now : before;
  });
}

export function createSharedUsage(now: () => number = Date.now): SharedUsage {
  let kept: { reading: UsageReading; until: number } | undefined;
  let underWay: { reading: Promise<UsageReading>; refresh: boolean } | undefined;
  let lastAsked: { usage: Promise<NormalizedUsageProvider[] | null>; at: number } | undefined;
  const shared: SharedUsage = {
    read(paseo, { refresh = false, live = false } = {}) {
      if (underWay && (!refresh || underWay.refresh)) return underWay.reading;
      if (!refresh && !live && kept && now() < kept.until) return Promise.resolve(kept.reading);
      const reading = readUsage(paseo, refresh);
      const mine = { reading, refresh };
      underWay = mine;
      const ended = (done?: UsageReading) => {
        // A refresh begun meanwhile takes the place of a plain reading.
        if (underWay !== mine) return;
        underWay = undefined;
        if (done?.usage.length) kept = { reading: done, until: now() + KEEP_MS };
      };
      reading.then(ended, () => ended());
      return reading;
    },
    async forHeldBack(paseo, known) {
      if (!lastAsked || now() - lastAsked.at >= HELD_BACK_MS) {
        const usage = shared.read(paseo, { refresh: true }).then(({ usage, refreshed }) => (refreshed ? usage : null), () => null);
        lastAsked = { usage, at: now() };
      }
      let timer: NodeJS.Timeout;
      const late = new Promise<null>((resolve) => { timer = setTimeout(resolve, WAIT_MS, null); });
      const asked = await Promise.race([lastAsked.usage, late]).finally(() => clearTimeout(timer));
      return newestOf(known, asked ?? []);
    },
  };
  return shared;
}
