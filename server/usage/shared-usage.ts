// One reading of the usage for everybody who only shows it or asks from another plugin. What moves a chat or mobilizes a pool
// reads anew (`fetchDaemonState`).

import type { PaseoApi } from "@getpaseo/client";
import { readUsage, type UsageReading } from "../paseo/daemon-state.ts";

const KEEP_MS = 10_000;

export interface SharedUsage {
  /** Rejects when no usage can be read. `refresh` = have the providers asked anew; `live` = not the kept reading, though one under way will do. */
  read(paseo: PaseoApi, asked?: { refresh?: boolean; live?: boolean }): Promise<UsageReading>;
}

export function createSharedUsage(now: () => number = Date.now): SharedUsage {
  let kept: { reading: UsageReading; until: number } | undefined;
  let underWay: { reading: Promise<UsageReading>; refresh: boolean } | undefined;
  return {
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
  };
}
