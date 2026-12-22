// Usage read through the paseo binary, for code without a daemon connection.

import { execFileSync } from "node:child_process";
import { resolvePaseoBin } from "../paseo/paseo-bin.ts";
import { normalizeUsageReports } from "./normalize.ts";

export function fetchUsageViaCli(paseoHome: string, refresh: boolean): {
  usage: ReturnType<typeof normalizeUsageReports>;
  warnings: string[];
} {
  const warnings: string[] = [];
  const bin = resolvePaseoBin();
  const runUsage = (withRefresh: boolean, timeoutMs: number): unknown | null => {
    const cliArgs = ["usage", "--json", "--home", paseoHome];
    if (withRefresh) cliArgs.push("--refresh");
    const env: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (!/^PASEO_/i.test(k)) env[k] = v;
    }
    const isCmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(bin);
    const stdout = isCmd
      ? execFileSync("cmd.exe", ["/d", "/s", "/c", bin, ...cliArgs], {
          encoding: "utf8",
          timeout: timeoutMs,
          env,
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        })
      : execFileSync(bin, cliArgs, {
          encoding: "utf8",
          timeout: timeoutMs,
          env,
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
    return JSON.parse(stdout);
  };

  if (refresh) {
    try {
      const raw = runUsage(true, 15_000);
      return { usage: normalizeUsageReports(raw), warnings };
    } catch {
      warnings.push("paseo usage --refresh failed or timed out; fell back to cached usage.");
    }
  }

  try {
    const raw = runUsage(false, 8_000);
    return { usage: normalizeUsageReports(raw), warnings };
  } catch (err) {
    warnings.push(`paseo usage failed: ${err instanceof Error ? err.message : String(err)}`);
    return { usage: [], warnings };
  }
}
