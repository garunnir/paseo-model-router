// What a model has cost in money, where its provider's own tool counts that. Display only: routing never reads it.

import { z } from "zod";

/** US dollars. Money is counted only where the login is paid per use (an API key): under a plan, and for a free model, it stays 0. */
export const SpendSchema = z.object({
  /** In the month the report names. */
  monthUsd: z.number(),
  /** Ever. Above 0 = paid per use. */
  everUsd: z.number(),
});
export type Spend = z.infer<typeof SpendSchema>;

export const SpendReportSchema = z.object({
  /** "2026-12": the running month where the daemon is. */
  month: z.string().regex(/^\d{4}-\d{2}$/),
  /** By provider in lower case, then by model as its profiles name it. Only a model with a count is there. */
  models: z.record(z.string(), z.record(z.string(), SpendSchema)),
});
export type SpendReport = z.infer<typeof SpendReportSchema>;

export const spendOf = (report: SpendReport | undefined, profile: { provider: string; model: string | null }): Spend | undefined =>
  report?.models[profile.provider.toLowerCase()]?.[profile.model ?? ""];
