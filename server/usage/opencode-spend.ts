// What OpenCode has counted as the cost of its models, from its own statistics (`opencode stats`).

import { existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Spend, SpendReport } from "../../shared/spend.ts";

const OPENCODE = "opencode";

const StatsSchema = z.object({
  range: z.object({ from: z.number() }),
  models: z.array(z.object({ model: z.object({ providerID: z.string(), id: z.string() }), cost: z.number() })),
});

export type Run = (command: string, args: string[], options: { timeout: number }) => Promise<{ stdout: string }>;

/** Per model as a Paseo profile names it (`<providerID>/<id>`), its variants (thinking levels) added up. */
export function costByModel(stats: unknown): { from: number; costs: Map<string, number> } {
  const { range, models } = StatsSchema.parse(stats);
  const costs = new Map<string, number>();
  for (const { model, cost } of models) {
    const name = `${model.providerID}/${model.id}`;
    costs.set(name, (costs.get(name) ?? 0) + cost);
  }
  return { from: range.from, costs };
}

// `--standalone`: a private server for this one answer. Without it the command starts OpenCode's background service
// and leaves it running.
// Run the binary directly so the timeout kills OpenCode itself, even with npm's Windows shim.
const npmExe = process.env.APPDATA && join(process.env.APPDATA, "npm/node_modules/@opencode/cli/bin/opencode.exe");
const command = process.platform === "win32" ? (npmExe && existsSync(npmExe) ? npmExe : "opencode.exe") : OPENCODE;
const stats = async (run: Run, range: string[]) =>
  costByModel(JSON.parse((await run(command, ["stats", "--models", "--json", "--standalone", ...range], { timeout: 20_000 })).stdout));

/** Every model OpenCode has run, by name. Throws when it cannot be asked, answers in another shape or for other days. */
export async function readOpenCodeSpend(run: Run, now: Date): Promise<Record<string, Spend>> {
  // `--days N` starts at midnight N-1 days before today: the day of the month reaches back to the 1st.
  const days = String(now.getDate());
  const [ever, month] = await Promise.all([stats(run, ["--all"]), stats(run, ["--days", days])]);
  // Said by OpenCode, not assumed: with another start the figure would be shown as this month's and be wrong.
  if (month.from !== new Date(now.getFullYear(), now.getMonth(), 1).getTime()) {
    throw new Error(`opencode stats --days ${days} starts at ${new Date(month.from).toISOString()}, not on the 1st`);
  }
  // Independent snapshots: a first charge can appear in the monthly reading alone.
  for (const [model, cost] of month.costs) {
    ever.costs.set(model, Math.max(cost, ever.costs.get(model) ?? 0));
  }
  return Object.fromEntries([...ever.costs].map(([model, everUsd]) => [model, { everUsd, monthUsd: month.costs.get(model) ?? 0 }]));
}

/** For the roster. With no profile on OpenCode it is not asked: it need not be installed. */
export async function spendReport(profiles: readonly { provider: string }[], run: Run, now: Date = new Date()): Promise<SpendReport> {
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const asked = profiles.some((profile) => profile.provider.toLowerCase() === OPENCODE);
  return { month, models: asked ? { [OPENCODE]: await readOpenCodeSpend(run, now) } : {} };
}
