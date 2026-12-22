// Work that only needs a clock. Hosted here because it can only run while the daemon does.

import { execCommand } from "@getpaseo/plugin/server";
import { startRepeating } from "./repeating.ts";
import { countMonths } from "./staff/month-record.ts";

/** The token-free usage ledger. Paseo is the source of its quota %. */
const RECORDER_SCRIPT = "Z:\\Work\\tools\\usage-ledger\\record.py";

export function startBackgroundJobs(): () => void {
  const stopUsageRecorder = startRepeating("usage ledger", () =>
    execCommand("python", [RECORDER_SCRIPT], { timeout: 5 * 60 * 1000 }),
  );
  // Daily is enough: a month closes on the 8th of the next one. The delay keeps it off the daemon's start.
  const stopMonthCount = startRepeating("monthly count", () => countMonths(execCommand), {
    firstDelayMs: 2 * 60 * 1000,
    intervalMs: 24 * 60 * 60 * 1000,
  });
  return () => {
    stopUsageRecorder();
    stopMonthCount();
  };
}
