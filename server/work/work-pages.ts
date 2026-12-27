// The pages of the works: for each, one page with its overview, which every session of the work starts with. A work is
// open while its file exists. The files are in no git, so nothing brings back one that was written over or deleted: who
// changes a page passes the revision it was given with it, and that has to be the revision of the page as it now stands.
// What a session was given is known to that session alone, so it is not recorded here.

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import path from "node:path";
import { buffer } from "node:stream/consumers";
import { NO_WORK } from "../../shared/session-category.ts";
import { replaceFile } from "../replace-file.ts";

/** Of UTF-8. Every session of the work carries the page, at every open. */
export const PAGE_MAX_BYTES = 6_000;
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** Windows takes these for a device, whatever the extension. */
const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

export interface WorkPage {
  text: string;
  /** Of the name and the bytes in the file: two works can have the same text, and two broken files can read as the same. */
  revision: string;
}

/** The one place where a name, wherever it came from, becomes a path. */
function pageFile(pluginDir: string, work: string): string {
  if (!SLUG.test(work) || DEVICE.test(work) || work === NO_WORK) {
    throw new Error(`"${work}" cannot name a work: use 1-64 of a-z, 0-9 and "-", not "-" first, not "${NO_WORK}" and no Windows device name`);
  }
  return path.join(pluginDir, "work-pages", `${work}.md`);
}

const revisionOf = (work: string, bytes: string | Buffer) => createHash("sha256").update(`${work}\0`).update(bytes).digest("hex").slice(0, 12);
const missing = (work: string) => new Error(`there is no page for the work "${work}"`);

/** null = there is none. Throws when it cannot be read or is too long. */
async function load(file: string, work: string): Promise<WorkPage | null> {
  try {
    // `end` is read too: one byte more than a page may have tells a longer one, however long it is or grows meanwhile.
    const bytes = await buffer(createReadStream(file, { end: PAGE_MAX_BYTES }));
    if (bytes.length > PAGE_MAX_BYTES) throw new Error(`the page has more than the ${PAGE_MAX_BYTES} bytes allowed: it was changed by hand, so shorten the file itself, ${file}`);
    return { text: bytes.toString("utf8"), revision: revisionOf(work, bytes) };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** Throws when that cannot be told. */
export async function workIsOpen(pluginDir: string, work: string): Promise<boolean> {
  try {
    await stat(pageFile(pluginDir, work));
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

/** Throws, with the reason, when there is no page to read. */
export async function readWorkPage(pluginDir: string, work: string): Promise<WorkPage> {
  const page = await load(pageFile(pluginDir, work), work);
  if (!page) throw missing(work);
  return page;
}

/** The page as a session of the work can start with it; throws when it cannot. */
export async function usableWorkPage(pluginDir: string, work: string): Promise<WorkPage> {
  const page = await readWorkPage(pluginDir, work);
  if (page.text.trim() === "") throw new Error(`the page of the work "${work}" is empty`);
  return page;
}

let last: Promise<unknown> = Promise.resolve();
/** One change after the other, each on the page as the one before left it. */
function inTurn<T>(change: () => Promise<T>): Promise<T> {
  const run = last.then(change);
  last = run.catch(() => {});
  return run;
}

async function checkRevision(file: string, work: string, revision: string | undefined) {
  const page = await load(file, work);
  if (!page) throw missing(work);
  if (page.revision !== revision) throw new Error(`that is not the revision of the page "${work}" as it now stands. Read it again before you change it`);
}

/** Makes the page when no revision is passed, else replaces all of it. Answers its new revision; throws, with the reason, when it is refused. */
export async function writeWorkPage(pluginDir: string, work: string, text: string, revision?: string): Promise<string> {
  const file = pageFile(pluginDir, work);
  if (text.trim() === "") throw new Error("the text is empty");
  const size = Buffer.byteLength(text, "utf8");
  if (size > PAGE_MAX_BYTES) throw new Error(`the text has ${size} bytes of UTF-8, at most ${PAGE_MAX_BYTES} are allowed`);
  return inTurn(async () => {
    if (revision !== undefined) await checkRevision(file, work, revision);
    else if (await load(file, work)) throw new Error(`there is already a page "${work}". To replace it, read it and pass its revision; for another work, take another name`);
    await replaceFile(file, text);
    return revisionOf(work, text);
  });
}

/** Deletes the page, which ends the work. Throws, with the reason, when it is refused. */
export async function endWorkPage(pluginDir: string, work: string, revision: string | undefined): Promise<void> {
  const file = pageFile(pluginDir, work);
  await inTurn(async () => {
    await checkRevision(file, work, revision);
    await rm(file);
  });
}
