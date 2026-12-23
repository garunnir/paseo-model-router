// Which project a folder belongs to: the git folder that all checkouts of a repository share, so an editor slot or a
// worktree is the same project as the main folder.

import { readFile, stat } from "node:fs/promises";
import path from "node:path";

/** Null when there is no such file or folder; any other failure is thrown, as the answer would be another project. */
async function ifThere<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (err) {
    if (["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) return null;
    throw err;
  }
}

async function gitDirOf(folder: string): Promise<string | null> {
  const dotGit = path.join(folder, ".git");
  const there = await ifThere(stat(dotGit));
  if (!there) return null;
  if (there.isDirectory()) return dotGit;
  const target = /^gitdir:\s*(.+?)\s*$/m.exec(await readFile(dotGit, "utf8"))?.[1];
  if (!target) throw new Error(`${dotGit} names no git folder`);
  return path.resolve(folder, target);
}

/** Null outside any repository. */
export async function projectKey(cwd: string): Promise<string | null> {
  for (let folder = path.resolve(cwd); ; folder = path.dirname(folder)) {
    const gitDir = await gitDirOf(folder);
    if (gitDir) {
      // Only a linked worktree has this file.
      const common = await ifThere(readFile(path.join(gitDir, "commondir"), "utf8"));
      const key = path.resolve(gitDir, common?.trim() ?? "").replaceAll("\\", "/");
      return process.platform === "win32" ? key.toLowerCase() : key;
    }
    if (path.dirname(folder) === folder) return null;
  }
}
