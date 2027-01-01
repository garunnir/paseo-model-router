// Work that only needs a clock. Hosted here because it can only run while the daemon does.

import { outside } from "./outside.ts";
import { startRepeating } from "./repeating.ts";
import { countMonths } from "./staff/month-record.ts";
import { cancelOnRepin, cancelRepinned, sweepWorkPages } from "./work/page-cleanup.ts";

export function startBackgroundJobs(): () => void {
  const { run, usageRecorder } = outside();
  // Paseo is the source of its quota %.
  const stopUsageRecorder = startRepeating("usage ledger", () =>
    run("python", [usageRecorder], { timeout: 5 * 60 * 1000 }),
  );
  // Daily is enough: a month closes on the 8th of the next one. The delay keeps it off the daemon's start.
  const stopMonthCount = startRepeating("monthly count", () => countMonths(run), {
    firstDelayMs: 2 * 60 * 1000,
    intervalMs: 24 * 60 * 60 * 1000,
  });
  const stopPinStream = cancelOnRepin();
  // For what the stream does not tell. The daemon is reached only while a grace runs.
  const stopRepinCheck = startRepeating("repin check", () => cancelRepinned(), { firstDelayMs: 60 * 1000, intervalMs: 60 * 1000 });
  const stopPageCleanup = startRepeating("work page cleanup", () => sweepWorkPages(), {
    firstDelayMs: 5 * 60 * 1000,
    intervalMs: 15 * 60 * 1000,
  });
  return () => {
    stopUsageRecorder();
    stopMonthCount();
    stopPinStream();
    stopRepinCheck();
    stopPageCleanup();
  };
}
