import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { type MonthRecord, monthScores, scoreLine, winnerOf } from "../../shared/staff/award.ts";
import { outside } from "../outside.ts";
import { testFolder, testOutside } from "../test-folder.ts";
import { countMonths, readMonths } from "./month-record.ts";

testOutside();

const row = (model: string, regressed: number, sessions: number, more = {}) => ({ model, sessions, regressed, pending: 0, large: 0, continued: 0, ...more });
const record = (models: MonthRecord["models"], final = true): MonthRecord => ({ v: 1, month: "2026-12", final, finalAt: "2027-01-07T15:00:00.000Z", minSample: 8, gaps: [], models });

test("the lowest rate wins, only once the month is final", () => {
  const models = [row("claude-opus-5-5", 3, 48), row("gemini-4-neon", 11, 30)];
  assert.equal(winnerOf(record(models))?.key, "claude-opus-5-5");
  assert.equal(winnerOf(record(models, false)), null);
});

test("too few sessions never win, and a bare alias is nobody", () => {
  assert.equal(winnerOf(record([row("claude-sonnet-5-5", 0, 7), row("sonnet", 0, 40), row("gemini-4-neon", 11, 30)]))?.key, "gemini-neon-4");
  assert.equal(winnerOf(record([row("claude-sonnet-5-5", 0, 7)])), null);
});

test("equal rates go to the one with more sessions", () => {
  assert.equal(winnerOf(record([row("claude-opus-5-6", 0, 9), row("claude-opus-5-5", 0, 36)]))?.key, "claude-opus-5-5");
});

test("one model under two ids is one employee", () => {
  assert.deepEqual(monthScores(record([row("gemini-4-neon", 1, 5), row("google/gemini-4-neon", 2, 5)])), [
    { key: "gemini-neon-4", sessions: 10, regressed: 3, pending: 0, large: 0 },
  ]);
});

test("the card says provisional, waiting or too few", () => {
  const models = [row("gemini-4-neon", 9, 27, { pending: 13, large: 22 }), row("gpt-6.3-astra", 0, 0, { pending: 25 }), row("claude-fable-5-2", 2, 4)];
  assert.equal(scoreLine(record(models, false), "gemini-neon-4"), "12월 회귀 33% (9/27) · 큰 작업 22건 · 대기 13건 · 잠정");
  assert.equal(scoreLine(record(models, false), "gpt-astra-6-3"), "12월 회귀 집계 대기 (25건)");
  assert.equal(scoreLine(record(models), "claude-fable-5-2"), "12월 회귀 50% (2/4) · 건수 부족");
  assert.equal(scoreLine(record(models), "claude-opus-5-5"), null);
});

test("a broken month file does not hide the others", async () => {
  const dir = testFolder();
  const originalError = console.error;
  console.error = () => {};
  try {
    await writeFile(path.join(dir, "2026-12.json"), JSON.stringify(record([row("gemini-4-neon", 1, 9)])));
    await writeFile(path.join(dir, "2027-01.json"), "{");
    await writeFile(path.join(dir, "2027-02.json.tmp"), "{}");
    const read = await readMonths(dir);
    assert.deepEqual([read.months.map((m) => m.month), read.unreadable], [["2026-12"], ["2027-01.json"]]);
    assert.deepEqual(await readMonths(path.join(dir, "missing")), { months: [], unreadable: [] });
  } finally {
    console.error = originalError;
  }
});

test("the count unpacks into a folder of its own where it is told to, and leaves nothing there, also when it fails", async () => {
  const base = path.join(testFolder(), "not there yet");
  for (const fails of [false, true]) {
    const used: string[] = [];
    const count = countMonths(async (command, args, { cwd, env }) => {
      if (command === "git") {
        assert.deepEqual(args.slice(-3), ["main:Tools", "model-eval", "session-queue/src/core/paths.ts"]);
        used.push(path.dirname(args[args.indexOf("-o") + 1]));
      }
      if (command === "tar") used.push(path.dirname(cwd ?? ""));
      if (command === "node") {
        assert.equal(args[0], path.join(used[0], "tool", "model-eval", "model-eval.mjs"));
        used.push(path.resolve(args[0], "../../.."));
      }
      assert.ok(existsSync(used[0]));
      assert.deepEqual(env, { ...outside().env, TEMP: used[0], TMP: used[0], TMPDIR: used[0] }, command);
      if (fails) throw new Error("no git");
    }, "/repo", base);
    await (fails ? assert.rejects(count, /no git/) : count);
    assert.deepEqual([new Set(used).size, used.length, path.dirname(used[0])], [1, fails ? 1 : 3, base]);
    assert.deepEqual(await readdir(base), []);
  }
});
