// The work page of a workspace: at most one, with the overview of the work its orchestrators hand out, which every orche
// session there starts with. A workspace has a work while its file exists. The files are in no git, so nothing brings
// back one that was written over or deleted: who changes a page passes the revision it was given with it, and that has to
// be the revision of the page as it now stands. What a session was given is known to that session alone, so it is not
// recorded here. Beside a page there may be its grace mark: when the workspace was first seen unpinned
// (`page-cleanup.ts` decides what that leads to; this file alone writes either).

import { createHash } from "node:crypto";
import { createReadStream, statSync } from "node:fs";
import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { buffer } from "node:stream/consumers";
import type { PinState } from "../paseo/workspace-snapshot.ts";
import { outside } from "../outside.ts";
import { replaceFile } from "../replace-file.ts";

/** Of UTF-8. The orchestrator carries the page, at every open. */
export const PAGE_MAX_BYTES = 6_000;
/** What Paseo's workspace IDs are made of (`wks_` and hex, 2026-12-28), with room to spare. */
const WORKSPACE_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** Windows takes these for a device, whatever the extension. */
const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const PAGE = ".md";
const MARK = ".unpinned";

export interface WorkPage {
  text: string;
  /** Of the workspace and the bytes in the file: two pages can have the same text, and two broken files can read as the same. */
  revision: string;
}

/** The folder of the pages: in Paseo's home, so that it outlives the plugin and is the same whatever folder it runs from. */
export const pagesFolder = (): string => path.join(outside().paseoHome, "plugin-data", "model-router", "work-pages");

/** The one place where a workspace ID, wherever it came from, becomes a path. */
function fileOf(workspaceId: string, extension: string): string {
  if (!WORKSPACE_ID.test(workspaceId) || DEVICE.test(workspaceId)) throw new Error(`"${workspaceId}" is no workspace ID a page can be kept for`);
  return path.join(pagesFolder(), `${workspaceId}${extension}`);
}

const revisionOf = (workspaceId: string, bytes: string | Buffer) => createHash("sha256").update(`${workspaceId}\0`).update(bytes).digest("hex").slice(0, 12);
const missing = () => new Error("this workspace has no work page");

/** null = there is none. Throws when it cannot be read or is too long. */
async function load(workspaceId: string): Promise<WorkPage | null> {
  const file = fileOf(workspaceId, PAGE);
  try {
    // `end` is read too: one byte more than a page may have tells a longer one, however long it is or grows meanwhile.
    const bytes = await buffer(createReadStream(file, { end: PAGE_MAX_BYTES }));
    if (bytes.length > PAGE_MAX_BYTES) throw new Error(`the page has more than the ${PAGE_MAX_BYTES} bytes allowed: it was changed by hand, so shorten the file itself, ${file}`);
    return { text: bytes.toString("utf8"), revision: revisionOf(workspaceId, bytes) };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** Throws when that cannot be told. At once, so that whoever decides by it has nothing to wait for in between. */
export const workIsOpen = (workspaceId: string): boolean => statSync(fileOf(workspaceId, PAGE), { throwIfNoEntry: false }) !== undefined;

/** Throws, with the reason, when there is no page to read. */
export async function readWorkPage(workspaceId: string): Promise<WorkPage> {
  const page = await load(workspaceId);
  if (!page) throw missing();
  return page;
}

/** The page as a session can start with it; null when there is none. Throws when it is there but cannot be given. */
export async function usableWorkPage(workspaceId: string): Promise<WorkPage | null> {
  const page = await load(workspaceId);
  if (page?.text.trim() === "") throw new Error(`the work page of the workspace ${workspaceId} is empty`);
  return page;
}

let last: Promise<unknown> = Promise.resolve();
/** One change after the other, each on the folder as the one before left it. Nothing in it waits for the network. */
function inTurn<T>(change: () => Promise<T>): Promise<T> {
  const run = last.then(change);
  last = run.catch(() => {});
  return run;
}

async function checkRevision(workspaceId: string, revision: string | undefined) {
  const page = await load(workspaceId);
  if (!page) throw missing();
  if (page.revision !== revision) throw new Error("that is not the revision of the page as it now stands. Read it again before you change it");
}

const dropMark = (workspaceId: string) => rm(fileOf(workspaceId, MARK), { force: true });

/** Makes the page when no revision is passed, else replaces all of it. Answers its new revision; throws, with the reason, when it is refused. */
export async function writeWorkPage(workspaceId: string, text: string, revision?: string): Promise<string> {
  const file = fileOf(workspaceId, PAGE);
  if (text.trim() === "") throw new Error("the text is empty");
  const size = Buffer.byteLength(text, "utf8");
  if (size > PAGE_MAX_BYTES) throw new Error(`the text has ${size} bytes of UTF-8, at most ${PAGE_MAX_BYTES} are allowed`);
  return inTurn(async () => {
    if (revision !== undefined) await checkRevision(workspaceId, revision);
    else if (await load(workspaceId)) throw new Error("this workspace has a work page already. To replace it, read it and pass its revision");
    // A mark left from a page before this one would count its time against the new one.
    else await dropMark(workspaceId);
    await replaceFile(file, text);
    return revisionOf(workspaceId, text);
  });
}

/** Deletes the page, and its mark, which ends the work. Throws, with the reason, when it is refused. */
export async function endWorkPage(workspaceId: string, revision: string | undefined): Promise<void> {
  await inTurn(async () => {
    await checkRevision(workspaceId, revision);
    await dropMark(workspaceId);
    await rm(fileOf(workspaceId, PAGE));
  });
}

/** The workspaces that have a page, and those that have a mark. Empty when the folder is not there. */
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
