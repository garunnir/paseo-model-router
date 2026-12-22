// Runs the token-free usage ledger (Z:/Work/tools/usage-ledger/record.py) shortly after load, then hourly.
// Hosted here because Paseo is the source of the quota %, so the ledger can only record while the daemon runs.

export const RECORDER_SCRIPT = "Z:\\Work\\tools\\usage-ledger\\record.py";

export interface RecorderTiming {
  firstDelayMs: number;
  intervalMs: number;
}

const DEFAULT_TIMING: RecorderTiming = { firstDelayMs: 20_000, intervalMs: 60 * 60 * 1000 };

/** Also runs the monthly count (month-record.ts). The next run is scheduled only after the previous one settles, so runs never overlap. Returns stop(). */
export function startRepeating(
  label: string,
  run: () => Promise<unknown>,
  timing: RecorderTiming = DEFAULT_TIMING,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const tick = async () => {
    const startedAt = Date.now();
    try {
      await run();
    } catch (err) {
      console.error(`[model-router] ${label} run failed:`, err);
    }
    if (!stopped) {
      timer = setTimeout(tick, Math.max(0, timing.intervalMs - (Date.now() - startedAt)));
    }
  };
  timer = setTimeout(tick, timing.firstDelayMs);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
