export interface RecorderTiming {
  firstDelayMs: number;
  intervalMs: number;
}

const DEFAULT_TIMING: RecorderTiming = { firstDelayMs: 20_000, intervalMs: 60 * 60 * 1000 };

/** The next run is scheduled only after the previous one settles, so runs never overlap. Returns stop(). */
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
