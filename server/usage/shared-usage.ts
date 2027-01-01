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
  /** What the providers say now, for a pick that an old reading keeps somebody from (`routing/held-back.ts`). They are asked once a minute at most; null = no answer, or not in time. */
  forHeldBack(paseo: PaseoApi): Promise<NormalizedUsageProvider[] | null>;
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
    forHeldBack(paseo) {
      if (!lastAsked || now() - lastAsked.at >= HELD_BACK_MS) {
        const usage = shared.read(paseo, { refresh: true }).then(({ usage, refreshed }) => (refreshed ? usage : null), () => null);
        lastAsked = { usage, at: now() };
      }
      let timer: NodeJS.Timeout;
      const late = new Promise<null>((resolve) => { timer = setTimeout(resolve, WAIT_MS, null); });
      return Promise.race([lastAsked.usage, late]).finally(() => clearTimeout(timer));
    },
  };
  return shared;
}
