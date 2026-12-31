// Monthly regression counts for the staff roster: runs model-eval's `months` as committed on `main` of Project_Pictureless
// (the main folder's own checkout may be behind) and reads the files it leaves in Logs/model-eval/months/.

import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { type MonthRecord, MonthRecordSchema } from "../../shared/staff/award.ts";
import { outside } from "../outside.ts";
import { pluginDir } from "../paseo/plugin-dir.ts";

const monthsDir = () => path.join(outside().gameRepo, "Logs", "model-eval", "months");

export type Exec = (command: string, args: string[], options: { cwd?: string; timeout: number; env: NodeJS.ProcessEnv }) => Promise<unknown>;

/** Unpacks the tool under `base`, by default in the plugin's own folder: the system's temporary one is on C. */
export async function countMonths(exec: Exec, repo: string = outside().gameRepo, base: string = path.join(pluginDir(), ".tmp")): Promise<void> {
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(path.join(base, "eval-"));
  // What a child puts in "temp" goes with the folder: the tool itself writes a file there while a month is open.
  const env = { ...outside().env, TEMP: dir, TMP: dir, TMPDIR: dir };
  try {
    const archive = path.join(dir, "tool.tar");
    await mkdir(path.join(dir, "tool"));
    // The whole folder it imports from, not the files of today: one more import would stop the count.
    await exec("git", ["-C", repo, "archive", "--format=tar", "-o", archive, "main:Tools", "model-eval", "session-queue/src/core"], { timeout: 60_000, env });
    // Relative path: GNU tar takes a drive letter for a remote host.
    await exec("tar", ["-xf", "../tool.tar"], { cwd: path.join(dir, "tool"), timeout: 60_000, env });
    await exec("node", [path.join(dir, "tool", "model-eval", "model-eval.mjs"), "months", "--repo", repo], { timeout: 10 * 60_000, env });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Oldest first. A month that cannot be read is named in `unreadable`; the others still show. */
export async function readMonths(dir: string = monthsDir()): Promise<{ months: MonthRecord[]; unreadable: string[] }> {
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
