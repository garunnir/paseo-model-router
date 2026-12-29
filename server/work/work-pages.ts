// Work pages: the overview of the work orchestrators hand out, which every orche session it belongs to starts with. A page
// belongs to a workspace, or to a work that is named and goes on in any checkout of its repository; either has at most
// one, and `pageOf` says which a session has. A work is open while its file exists. The files are in no git, so nothing brings
// back one that was written over or deleted: who changes a page passes the revision it was given with it, and that has to
// be the revision of the page as it now stands. What a session was given is known to that session alone, so it is not
// recorded here. Beside a page there may be its grace mark: when the workspace was first seen unpinned
// (`page-cleanup.ts` decides what that leads to; this file alone writes either). The page of a named work has none: it stays
// until it is ended.

import { createHash } from "node:crypto";
import { createReadStream, statSync } from "node:fs";
import { readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { buffer } from "node:stream/consumers";
import { pageWorkspace, type SessionFacts, WORK_LABEL } from "../../shared/session-category.ts";
import { projectKey } from "../memory/project-key.ts";
import type { PinState } from "../paseo/workspace-snapshot.ts";
import { outside } from "../outside.ts";
import { replaceFile } from "../replace-file.ts";

/** Of UTF-8. The orchestrator carries the page, at every open. */
export const PAGE_MAX_BYTES = 6_000;
/** What Paseo's workspace IDs are made of (`wks_` and hex, 2026-12-28), with room to spare. */
const WORKSPACE_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** Windows takes these for a device, whatever the extension. */
const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
/** Lower case alone, as Windows takes `A` and `a` for one file. Any other name is refused: made to fit, two works could become one. */
const WORK = /^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/;
const WORK_MAX = 100;
/** The project, then the work with `~` for each `/`. No workspace ID has a `~`, and no work. */
const NAMED = /^([0-9a-f]{12})~([a-z0-9_~-]+)$/;
const PAGE = ".md";
const MARK = ".unpinned";

export interface WorkPage {
  text: string;
  /** Of the workspace and the bytes in the file: two pages can have the same text, and two broken files can read as the same. */
  revision: string;
}

/** The folder of the pages: in Paseo's home, so that it outlives the plugin and is the same whatever folder it runs from. */
export const pagesFolder = (home: string = outside().paseoHome): string => path.join(home, "plugin-data", "model-router", "work-pages");

const shortHash = (...of: (string | Buffer)[]) => of.reduce((hash, part) => hash.update(part), createHash("sha256")).digest("hex").slice(0, 12);

/** The repository a folder belongs to, short enough for a file name; null when there is none or it cannot be told. */
export async function projectId(cwd: string): Promise<string | null> {
  // In here, as a chat on no named work needs no project and must not fail for want of one.
  try {
    const key = await projectKey(cwd);
    return key === null ? null : shortHash(key);
  } catch {
    return null;
  }
}

/** The page of a named work. Throws, with the reason, when there can be none. */
export function namedPage(project: string | null, work: string): string {
  if (work.length > WORK_MAX || !WORK.test(work)) throw new Error(`"${work}" is no name of a work: lower-case a-z, 0-9, - and _, with single slashes between, at most ${WORK_MAX} characters`);
  if (!project) throw new Error("a work is named within a repository, and none could be read for this session's folder");
  return `${project}~${work.replaceAll("/", "~")}`;
}

/**
 * The page a session is bound to, null when it may have none: that of the work its label names, else its workspace's.
 * `project` = `projectId` of its folder. Throws for a label that names no page: the workspace's page is not meant then, and
 * one written there would hold the chats in it.
 */
export function pageOf(session: SessionFacts, project: string | null): string | null {
  const workspaceId = pageWorkspace(session);
  const work = session.labels?.[WORK_LABEL];
  return workspaceId === null || work === undefined ? workspaceId : namedPage(project, work);
}

/** The one place where the key of a page, a workspace ID or what `namedPage` made, wherever it came from, becomes a path. */
function fileOf(page: string, extension: string): string {
  if (!NAMED.test(page) && (!WORKSPACE_ID.test(page) || DEVICE.test(page))) throw new Error(`"${page}" is no workspace ID a page can be kept for`);
  return path.join(pagesFolder(), `${page}${extension}`);
}

const revisionOf = (page: string, bytes: string | Buffer) => shortHash(`${page}\0`, bytes);
const missing = () => new Error("there is no work page");

/** null = there is none. Throws when it cannot be read or is too long. */
async function load(key: string): Promise<WorkPage | null> {
  const file = fileOf(key, PAGE);
  try {
    // `end` is read too: one byte more than a page may have tells a longer one, however long it is or grows meanwhile.
    const bytes = await buffer(createReadStream(file, { end: PAGE_MAX_BYTES }));
    if (bytes.length > PAGE_MAX_BYTES) throw new Error(`the page has more than the ${PAGE_MAX_BYTES} bytes allowed: it was changed by hand, so shorten the file itself, ${file}`);
    return { text: bytes.toString("utf8"), revision: revisionOf(key, bytes) };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** Throws when that cannot be told. At once, so that whoever decides by it has nothing to wait for in between. */
export const workIsOpen = (key: string): boolean => statSync(fileOf(key, PAGE), { throwIfNoEntry: false }) !== undefined;

/** Throws, with the reason, when there is no page to read. */
export async function readWorkPage(key: string): Promise<WorkPage> {
  const page = await load(key);
  if (!page) throw missing();
  return page;
}

/** The page as a session can start with it; null when there is none. Throws when it is there but cannot be given. */
export async function usableWorkPage(key: string): Promise<WorkPage | null> {
  const page = await load(key);
  if (page?.text.trim() === "") throw new Error(`the work page ${key} is empty`);
  return page;
}

let last: Promise<unknown> = Promise.resolve();
/** One change after the other, each on the folder as the one before left it. Nothing in it waits for the network. */
function inTurn<T>(change: () => Promise<T>): Promise<T> {
  const run = last.then(change);
  last = run.catch(() => {});
  return run;
}

/** Given the text of the page as it stands, null when there is none; says at once whether there is anything to check. A check throws to refuse. */
type CheckOf = (before: string | null) => (() => Promise<void>) | null;

/**
 * One change of a page, on what `load` answers. A check may wait for the network, so it runs outside the turn and the change
 * asks for another: `load` then refuses a page that was changed meanwhile, as it has another revision.
 */
async function changePage<T>(load: () => Promise<WorkPage | null>, checkOf: CheckOf | undefined, change: (page: WorkPage | null) => Promise<T>): Promise<T> {
  const run = (isChecked: boolean) =>
    inTurn(async () => {
      const page = await load();
      const check = isChecked ? null : checkOf?.(page?.text ?? null);
      return check ? { check } : { done: await change(page) };
    });
  const first = await run(false);
  if (!first.check) return first.done;
  await first.check();
  return (await run(true)).done as T;
}

async function checkRevision(key: string, revision: string | undefined): Promise<WorkPage> {
  const page = await load(key);
  if (!page) throw missing();
  if (page.revision !== revision) throw new Error("that is not the revision of the page as it now stands. Read it again before you change it");
  return page;
}

/** The page a write takes the place of, null when it makes one. Throws when that is not what the writer was given. */
async function replacedPage(key: string, revision: string | undefined): Promise<WorkPage | null> {
  if (revision !== undefined) return checkRevision(key, revision);
  if (await load(key)) throw new Error("there is a work page already. To replace it, read it and pass its revision");
  return null;
}

const dropMark = (key: string) => rm(fileOf(key, MARK), { force: true });

/**
 * Makes the page when no revision is passed, else replaces all of it. Answers its new revision; throws, with the reason, when it is refused.
 */
export async function writeWorkPage(key: string, text: string, revision?: string, checkOf?: CheckOf): Promise<string> {
  const file = fileOf(key, PAGE);
  if (text.trim() === "") throw new Error("the text is empty");
  const size = Buffer.byteLength(text, "utf8");
  if (size > PAGE_MAX_BYTES) throw new Error(`the text has ${size} bytes of UTF-8, at most ${PAGE_MAX_BYTES} are allowed`);
  return changePage(() => replacedPage(key, revision), checkOf, async (page) => {
    // A mark left from a page before this one would count its time against the new one.
    if (!page) await dropMark(key);
    await replaceFile(file, text);
    return revisionOf(key, text);
  });
}

/** Deletes the page, and its mark, which ends the work. Throws, with the reason, when it is refused. */
export async function endWorkPage(key: string, revision: string | undefined, checkOf?: CheckOf): Promise<void> {
  await changePage(() => checkRevision(key, revision), checkOf, async () => {
    await dropMark(key);
    await rm(fileOf(key, PAGE));
  });
}

/** The workspaces that have a page, and those that have a mark; named works are not among them. Empty when the folder is not there. */
export async function pagesAndMarks(): Promise<{ pages: string[]; marks: string[] }> {
  let names: string[];
  try {
    names = await readdir(pagesFolder());
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { pages: [], marks: [] };
    throw err;
  }
  const of = (extension: string) => names.filter((name) => name.endsWith(extension)).map((name) => name.slice(0, -extension.length)).filter((id) => WORKSPACE_ID.test(id) && !DEVICE.test(id));
  return { pages: of(PAGE), marks: of(MARK) };
}

export interface NamedPage {
  /** As the queue names the branch. */
  work: string;
  file: string;
  updatedAt: string;
}

/** The pages of the named works of a folder's project. Throws, with the reason, when they cannot be told. Only reads: another process may ask. */
export async function namedPages(cwd: string, home: string): Promise<NamedPage[]> {
  const project = await projectId(cwd);
  if (!project) throw new Error(`no repository could be read for ${cwd}`);
  const folder = pagesFolder(home);
  const names = await readdir(folder).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return [];
    throw err;
  });
  const pages = names.sort().map(async (name): Promise<NamedPage[]> => {
    const [, its, work] = (name.endsWith(PAGE) && NAMED.exec(name.slice(0, -PAGE.length))) || [];
    if (its !== project) return [];
    const file = path.join(folder, name);
    // Ended since the folder was read.
    const there = await stat(file).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return null;
      throw err;
    });
    return there ? [{ work: work.replaceAll("~", "/"), file, updatedAt: there.mtime.toISOString() }] : [];
  });
  return (await Promise.all(pages)).flat();
}

/** What the mark says, as it is written; null when there is none. Throws when it cannot be read. */
export async function readMark(workspaceId: string): Promise<string | null> {
  try {
    return await readFile(fileOf(workspaceId, MARK), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** Marks a page's workspace as seen unpinned at `since`, when the page is there and has no mark yet. */
export async function markUnpinned(workspaceId: string, since: string): Promise<void> {
  await inTurn(async () => {
    if ((await load(workspaceId)) && (await readMark(workspaceId)) === null) await replaceFile(fileOf(workspaceId, MARK), since);
  });
}

/** Takes the mark away: the workspace is pinned again, or its page is gone. */
export async function clearMark(workspaceId: string): Promise<void> {
  await inTurn(() => dropMark(workspaceId));
}

/**
 * Deletes the page of a workspace whose grace is over, only while the page has the revision and the mark the text it had
 * when that was decided, and `checkPin`, asked last, confirms the unpin. Answers whether it was deleted.
 */
export async function expireWorkPage(workspaceId: string, mark: string, revision: string, checkPin: () => Promise<PinState>): Promise<boolean> {
  return inTurn(async () => {
    if ((await readMark(workspaceId)) !== mark || (await load(workspaceId))?.revision !== revision) return false;
    const pin = await checkPin();
    if (pin === "pinned") await dropMark(workspaceId);
    if (pin !== "unpinned") return false;
    await dropMark(workspaceId);
    await rm(fileOf(workspaceId, PAGE));
    return true;
  });
}
