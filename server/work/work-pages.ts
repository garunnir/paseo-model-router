// The pages of the works: for each, one page with its overview, which every session of the work starts with. A work is
// open while its file exists. The files are in no git, so nothing brings back one that was written over or deleted:
// only a session that was given a page as it now stands may change it.

import { createHash } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { NO_WORK } from "../../shared/session-category.ts";
import { replaceFile } from "../replace-file.ts";

/** Of UTF-8. Every session of the work carries the page, at every open. */
export const PAGE_MAX_BYTES = 6_000;
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const isWorkSlug = (work: string): boolean => work !== NO_WORK && SLUG.test(work);
export const SLUG_RULE = `a work is named by 1-64 of a-z, 0-9 and "-", not starting with "-"; "${NO_WORK}" is no name`;

export interface WorkPage {
  text: string;
  /** Why no session can start with it, null when one can. A page changed by hand may be any of these. */
  problem: string | null;
}

/** null = there is no such page. Throws when it is there and cannot be read. */
async function readPage(file: string): Promise<WorkPage | null> {
  let bytes: Buffer;
  try {
    bytes = await readFile(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  const text = bytes.toString("utf8");
  return { text, problem: pageProblem(text, bytes.length) };
}

function pageProblem(text: string, bytes = Buffer.byteLength(text, "utf8")): string | null {
  if (text.trim() === "") return "is empty";
  return bytes > PAGE_MAX_BYTES ? `has ${bytes} bytes of UTF-8, at most ${PAGE_MAX_BYTES} are allowed` : null;
}

export interface WorkPages {
  read(work: string): Promise<WorkPage | null>;
  /** The session was shown this text of the page: it may change the page while it still says that. */
  shown(agentId: string, work: string, text: string): void;
  /** Makes or replaces the whole page. Answers why not, null when it is done. */
  write(agentId: string, work: string, text: string): Promise<string | null>;
  /** Deletes the page, which ends the work. Answers why not, null when it is done. */
  end(agentId: string, work: string): Promise<string | null>;
}

/** `pluginDir` is asked at every call: Paseo's config may name another folder meanwhile. */
export function createWorkPages(pluginDir: () => string): WorkPages {
  /** What each session was last shown of each page. Gone after a plugin reload: then a session reads the page again. */
  const seen = new Map<string, string>();
  let last: Promise<unknown> = Promise.resolve();

  const key = (agentId: string, work: string) => `${agentId} ${work}`;
  const digest = (text: string) => createHash("sha256").update(text).digest("base64");
  // The name becomes a path here, wherever it came from.
  const fileOf = (work: string) => {
    if (!isWorkSlug(work)) throw new Error(`"${work}" names no work: ${SLUG_RULE}`);
    return path.join(pluginDir(), "work-pages", `${work}.md`);
  };
  const read = async (work: string) => readPage(fileOf(work));
  const shown = (agentId: string, work: string, text: string) => void seen.set(key(agentId, work), digest(text));
  const notGiven = (agentId: string, work: string, page: WorkPage) =>
    seen.get(key(agentId, work)) === digest(page.text)
      ? null
      : `there is a page for "${work}" and you were not given it as it now stands. Read it first; if it is another work, take another name.`;
  /** One change after the other, each on the page as the one before left it. */
  const inTurn = <T>(change: () => Promise<T>): Promise<T> => {
    const run = last.then(change);
    last = run.catch(() => {});
    return run;
  };

  return {
    read,
    shown,
    write: (agentId, work, text) =>
      inTurn(async () => {
        const problem = pageProblem(text);
        if (problem) return `the text ${problem}.`;
        const page = await read(work);
        const refused = page && notGiven(agentId, work, page);
        if (refused) return refused;
        await replaceFile(fileOf(work), text);
        shown(agentId, work, text);
        return null;
      }),
    end: (agentId, work) =>
      inTurn(async () => {
        const page = await read(work);
        if (!page) return `there is no page for "${work}".`;
        const refused = notGiven(agentId, work, page);
        if (refused) return refused;
        await rm(fileOf(work));
        seen.delete(key(agentId, work));
        return null;
      }),
  };
}
