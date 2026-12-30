import assert from "node:assert/strict";
import { test } from "node:test";
import { testOutside } from "../test-folder.ts";
import { costByModel, type Run, spendReport } from "./opencode-spend.ts";

testOutside();

// 2026-12-23, early afternoon, wherever the test runs.
const NOW = new Date(2026, 11, 23, 13);
const FIRST = new Date(2026, 11, 1).getTime();

const row = (providerID: string, id: string, cost: number, variant = "default") => ({ model: { id, providerID, variant }, steps: 1, cost });
const EVER = [row("anthropic", "claude-opus-5-6", 9.25), row("anthropic", "claude-opus-5-6", 0.5, "high"), row("opencode", "deepseek-v4.1-flash-free", 0, "max")];

/** OpenCode as a command: answers `--all` with `ever` and `--days` with `month`, and notes what it was asked. */
function opencode(month: unknown[], from = FIRST, ever: unknown[] = EVER) {
  const asked: string[][] = [];
  const run: Run = async (command, args) => {
    asked.push([command, ...args]);
    return { stdout: JSON.stringify(args.includes("--all") ? { range: { from: 0 }, models: ever } : { range: { from }, models: month }) };
  };
  return { run, asked };
}

test("a model's variants are one model, named as a Paseo profile names it", () => {
  assert.deepEqual([...costByModel({ range: { from: 1 }, models: EVER }).costs], [["anthropic/claude-opus-5-6", 9.75], ["opencode/deepseek-v4.1-flash-free", 0]]);
});

test("every model OpenCode has run has its cost ever and since the 1st, also when it did not run this month", async () => {
  const { run, asked } = opencode([row("opencode", "deepseek-v4.1-flash-free", 0)]);
  assert.deepEqual(await spendReport([{ provider: "claude" }, { provider: "OpenCode" }], run, NOW), {
    month: "2026-12",
    models: { opencode: { "anthropic/claude-opus-5-6": { everUsd: 9.75, monthUsd: 0 }, "opencode/deepseek-v4.1-flash-free": { everUsd: 0, monthUsd: 0 } } },
  });
  assert.deepEqual(asked.map((args) => args.join(" ")).sort(), [
    "opencode stats --models --json --standalone --all",
    "opencode stats --models --json --standalone --days 23",
  ]);
});

test("the monthly snapshot can contain a first charge or a new model", async () => {
  const { run } = opencode([row("a", "first", 1), row("a", "new", 2)], FIRST, [row("a", "first", 0)]);
  const report = await spendReport([{ provider: "opencode" }], run, NOW);
  assert.deepEqual(report.models.opencode, {
    "a/first": { everUsd: 1, monthUsd: 1 },
    "a/new": { everUsd: 2, monthUsd: 2 },
  });
});

test("a month figure for other days than since the 1st is refused", async () => {
  const fromThe2nd = new Date(2026, 11, 2).getTime();
  await assert.rejects(spendReport([{ provider: "opencode" }], opencode([], fromThe2nd).run, NOW), /not on the 1st/);
});

test("an answer in another shape is refused, not read as no cost", async () => {
  await assert.rejects(spendReport([{ provider: "opencode" }], opencode([], FIRST, [{ model: "anthropic/claude-opus-5-6", cost: "9.25" }]).run, NOW));
});

test("with no profile on OpenCode it is not asked", async () => {
  const { run, asked } = opencode([]);
  assert.deepEqual(await spendReport([{ provider: "claude" }], run, NOW), { month: "2026-12", models: {} });
  assert.deepEqual(asked, []);
});

test("concurrent and warm roster reads share both statistics processes", async () => {
  const {run,asked} = opencode([]);
  const get = () => spendReport([{provider:"opencode"}],run,NOW);
  const [a,b] = await Promise.all([get(),get()]);
  assert.deepEqual(a,b);
  assert.deepEqual(await get(),a);
  assert.equal(asked.length,2);
});
