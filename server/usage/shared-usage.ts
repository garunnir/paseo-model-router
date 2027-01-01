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

/** Whatever comes from here holds of each provider the newest report seen so far: one that is read later can be an older one. */
export interface SharedUsage {
  /** Rejects when no usage can be read. `refresh` = have the providers asked anew; `live` = not the kept reading, though one under way will do. */
  read(paseo: PaseoApi, asked?: { refresh?: boolean; live?: boolean }): Promise<UsageReading>;
  /** For a reading made elsewhere: counts it in, and gives the newest of its providers. */
  newest(usage: readonly NormalizedUsageProvider[]): NormalizedUsageProvider[];
  /** What the providers say now, for a pick that an old reading keeps somebody from (`routing/held-back.ts`). They are asked once a minute at most. */
  forHeldBack(paseo: PaseoApi, known: readonly NormalizedUsageProvider[]): Promise<NormalizedUsageProvider[]>;
}

const readAt = (reports: readonly NormalizedUsageProvider[]) => Math.max(0, ...reports.map(({ fetchedAt }) => Date.parse(fetchedAt ?? "") || 0));

export function createSharedUsage(now: () => number = Date.now): SharedUsage {
  /** By provider, which can have several reports, one per account. */
  const seen = new Map<string, NormalizedUsageProvider[]>();
  let kept: { reading: UsageReading; until: number } | undefined;
  let underWay: { reading: Promise<UsageReading>; refresh: boolean } | undefined;
  let lastAsked: { usage: Promise<NormalizedUsageProvider[] | null>; at: number } | undefined;
  const idsOf = (usage: readonly NormalizedUsageProvider[]) => [...new Set(usage.map(({ providerId }) => providerId))];
  const seenOf = (usage: readonly NormalizedUsageProvider[]) => idsOf(usage).flatMap((id) => seen.get(id) ?? []);
  const shared: SharedUsage = {
    newest(usage) {
      for (const id of idsOf(usage)) {
        const reports = usage.filter(({ providerId }) => providerId === id);
        // One without a time counts as read when it came.
        const at = readAt(reports);
        if (at === 0 || at >= readAt(seen.get(id) ?? [])) seen.set(id, reports);
      }
      return seenOf(usage);
    },
    read(paseo, { refresh = false, live = false } = {}) {
      if (underWay && (!refresh || underWay.refresh)) return underWay.reading;
      if (!refresh && !live && kept && now() < kept.until) return Promise.resolve({ ...kept.reading, usage: seenOf(kept.reading.usage) });
      const reading = readUsage(paseo, refresh).then((done) => ({ ...done, usage: shared.newest(done.usage) }));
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
      shared.newest(known);
      if (!lastAsked || now() - lastAsked.at >= HELD_BACK_MS) {
        const usage = shared.read(paseo, { refresh: true }).then(({ usage, refreshed }) => (refreshed ? usage : null), () => null);
        lastAsked = { usage, at: now() };
      }
      let timer: NodeJS.Timeout;
      const late = new Promise<null>((resolve) => { timer = setTimeout(resolve, WAIT_MS, null); });
      const asked = await Promise.race([lastAsked.usage, late]).finally(() => clearTimeout(timer));
      return seenOf([...known, ...(asked ?? [])]);
    },
  };
  return shared;
}
