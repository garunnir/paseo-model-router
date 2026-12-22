// Monthly regression counts for the staff roster: runs model-eval's `months` as committed on `main` of Project_Pictureless
// (the main folder's own checkout may be behind) and reads the files it leaves in Logs/model-eval/months/.

import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type MonthRecord, MonthRecordSchema } from "../../shared/staff/award.ts";

export const GAME_REPO = "Z:\\Work\\Project\\Project_Pictureless";
const MONTHS_DIR = path.join(GAME_REPO, "Logs", "model-eval", "months");

export type Exec = (command: string, args: string[], options: { cwd?: string; timeout: number }) => Promise<unknown>;

export async function countMonths(exec: Exec, repo: string = GAME_REPO): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), "model-router-eval-"));
  try {
    const archive = path.join(dir, "tool.tar");
    await mkdir(path.join(dir, "tool"));
    await exec("git", ["-C", repo, "archive", "--format=tar", "-o", archive, "main:Tools/model-eval"], { timeout: 60_000 });
    // Relative path: GNU tar reads "C:\..." as a remote host.
    await exec("tar", ["-xf", "../tool.tar"], { cwd: path.join(dir, "tool"), timeout: 60_000 });
    await exec("node", [path.join(dir, "tool", "model-eval.mjs"), "months", "--repo", repo], { timeout: 10 * 60_000 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Oldest first. A month that cannot be read is named in `unreadable`; the others still show. */
export async function readMonths(dir: string = MONTHS_DIR): Promise<{ months: MonthRecord[]; unreadable: string[] }> {
  const names = await readdir(dir).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return [];
    throw err;
  });
  const months: MonthRecord[] = [];
  const unreadable: string[] = [];
  for (const name of names.filter((n) => /^\d{4}-\d{2}\.json$/.test(n)).sort()) {
    try {
      months.push(MonthRecordSchema.parse(JSON.parse(await readFile(path.join(dir, name), "utf8"))));
    } catch (err) {
      unreadable.push(name);
      console.error(`[model-router] month record ${name} skipped:`, err);
    }
  }
  return { months, unreadable };
}
