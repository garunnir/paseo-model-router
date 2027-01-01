// Usage read through the paseo binary, for code without a daemon connection.

import { outside } from "../outside.ts";
import { REFRESH_TIMEOUT_MS } from "../paseo/daemon-state.ts";
import { normalizeUsageReports } from "./normalize.ts";

export async function fetchUsageViaCli(paseoHome: string, refresh: boolean): Promise<{
  usage: ReturnType<typeof normalizeUsageReports>;
  warnings: string[];
}> {
  const warnings: string[] = [];
  const runUsage = async (withRefresh: boolean, timeoutMs: number): Promise<unknown> => {
    const cliArgs = ["usage", "--json", "--home", paseoHome];
    if (withRefresh) cliArgs.push("--refresh");
    const env: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(outside().env)) {
      if (!/^PASEO_/i.test(k)) env[k] = v;
    }
    const { stdout } = await outside().run(outside().paseoBin, cliArgs, { timeout: timeoutMs, env });
    return JSON.parse(stdout);
  };

  if (refresh) {
    try {
      const raw = await runUsage(true, REFRESH_TIMEOUT_MS);
      return { usage: normalizeUsageReports(raw), warnings };
    } catch {
      warnings.push("paseo usage --refresh failed or timed out; fell back to cached usage.");
    }
  }

  try {
    const raw = await runUsage(false, 8_000);
    return { usage: normalizeUsageReports(raw), warnings };
  } catch (err) {
    warnings.push(`paseo usage failed: ${err instanceof Error ? err.message : String(err)}`);
    return { usage: [], warnings };
  }
}
