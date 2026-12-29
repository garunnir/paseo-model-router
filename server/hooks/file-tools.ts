// Reading files without a shell, for sealed Codex sessions (`work/seal.ts`): Codex has no tool of its own for it. They write
// nothing and start no process. What they read and give is bounded, as the plugin's process serves every session. For the
// same reason nothing the agent sends becomes a regular expression: a bad one would stop that process.

import { constants, type Dirent } from "node:fs";
import { type FileHandle, open, opendir, realpath } from "node:fs/promises";
import path from "node:path";
import { type AgentToolContext, defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";

const KIB = 1024;
const MAX_READ_BYTES = 4 * KIB * KIB;
const MAX_SEARCHED_BYTES = KIB * KIB;
const MAX_ANSWER_BYTES = 64 * KIB;
const MAX_LINE = 1_000;
const MAX_LINES = 2_000;
const MAX_FOUND = 500;
const MAX_VISITED = 50_000;
const MAX_MS = 10_000;
/** Not gone into from a folder above; one that is named is. */
const SKIPPED = new Set([".git", "node_modules", "Library", "Temp"]);

/** The file or folder itself, behind any link. Looked at before the disk is asked too: asking a network path already signs in there. */
async function locate(cwd: string, file: string): Promise<string> {
  const local = (full: string) => {
    if (/^[\\/]{2}/.test(full)) throw new Error("network and device paths are not read");
    return full;
  };
  return local(await realpath(local(path.resolve(cwd, file))));
}

/** What is asked of the open file is true of what is then read, also when another takes its place. */
async function withFile<Result>(file: string, act: (handle: FileHandle, size: number) => Promise<Result>): Promise<Result> {
  // Without waiting, or a pipe of that name would hold the call for good.
  const handle = await open(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const found = await handle.stat();
    if (!found.isFile()) throw new Error("this is not a file; list_files shows a folder");
    return await act(handle, found.size);
  } finally {
    await handle.close();
  }
}

/** Null = not UTF-8 text. Throws for more than `most` bytes. What is added to the file meanwhile is left out. */
const readText = (file: string, most: number): Promise<string | null> =>
  withFile(file, async (handle, size) => {
    if (size > most) throw new Error(`the file has ${size} bytes, and at most ${most} are read`);
    const buffer = Buffer.allocUnsafe(size);
    let filled = 0;
    for (let got = -1; got !== 0 && filled < buffer.length; filled += got) got = (await handle.read(buffer, filled, buffer.length - filled, null)).bytesRead;
    const bytes = buffer.subarray(0, filled);
    if (bytes.includes(0)) return null;
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return null;
    }
  });

/** One at a time: a list of all lines of a file of line ends alone takes many times its size. */
function* linesOf(text: string): Generator<string> {
  for (let from = 0; from < text.length; ) {
    const end = text.indexOf("\n", from);
    const line = text.slice(from, end < 0 ? undefined : end);
    yield line.endsWith("\r") ? line.slice(0, -1) : line;
    if (end < 0) return;
    from = end + 1;
  }
}
const cut = (line: string, from = 0): string => `${from > 0 ? "…" : ""}${line.slice(from, from + MAX_LINE)}${line.length > from + MAX_LINE ? "…" : ""}`;

/** Lines up to a size and a number; `add` answers whether there was room. */
function answerOf(maxLines: number) {
  const lines: string[] = [];
  let bytes = 0;
  return {
    lines,
    add(line: string): boolean {
      bytes += Buffer.byteLength(line) + 1;
      if (lines.length >= maxLines || bytes > MAX_ANSWER_BYTES) return false;
      lines.push(line);
      return true;
    },
  };
}

/** Whether the pattern covers all items. `isAny` = a part that stands for any number of them. */
function covers<Item>(items: ArrayLike<Item>, pattern: ArrayLike<Item>, isAny: (part: Item) => boolean, fits: (item: Item, part: Item) => boolean): boolean {
  let item = 0;
  let part = 0;
  let any = -1;
  let from = 0;
  while (item < items.length) {
    if (part < pattern.length && isAny(pattern[part])) {
      any = part++;
      from = item;
    } else if (part < pattern.length && fits(items[item], pattern[part])) {
      item += 1;
      part += 1;
    } else if (any >= 0) {
      part = any + 1;
      item = ++from;
    } else return false;
  }
  while (part < pattern.length && isAny(pattern[part])) part += 1;
  return part === pattern.length;
}
const nameFits = (name: string, pattern: string) => covers<string>(name, pattern, (part) => part === "*", (char, part) => part === "?" || part === char);

/** `file` with `/`. A glob without `/` is about the name alone. */
export function globFits(file: string, glob: string): boolean {
  if (!glob.includes("/")) return nameFits(path.posix.basename(file), glob);
  return covers(file.split("/"), glob.split("/"), (part) => part === "**", nameFits);
}

/** `stopped` = why not all was looked at. */
interface Walk {
  signal: AbortSignal;
  until: number;
  visited: number;
  stopped?: string;
}
const newWalk = (signal: AbortSignal): Walk => ({ signal, until: Date.now() + MAX_MS, visited: 0 });

/** What is in one folder, in the order of the disk and one at a time, until the walk has seen enough. */
async function* entriesOf(folder: string, walk: Walk): AsyncGenerator<Dirent> {
  for await (const entry of await opendir(folder)) {
    if (walk.signal.aborted) throw new Error("stopped");
    if (++walk.visited > MAX_VISITED) walk.stopped = `${MAX_VISITED} entries`;
    else if (Date.now() > walk.until) walk.stopped = `${MAX_MS / 1000} seconds`;
    if (walk.stopped) return;
    yield entry;
  }
}

/** The files below a folder, as paths from it with `/`. Links are not followed. */
async function* filesBelow(root: string, walk: Walk, below = ""): AsyncGenerator<string> {
  const folders: string[] = [];
  try {
    for await (const entry of entriesOf(path.join(root, below), walk)) {
      if (entry.isFile()) yield below + entry.name;
      else if (entry.isDirectory() && !SKIPPED.has(entry.name)) folders.push(`${below}${entry.name}/`);
    }
  } catch (err) {
    // A folder that cannot be read below the one asked for costs only itself.
    if (!below || walk.signal.aborted) throw err;
  }
  for (const folder of folders) {
    if (walk.stopped) return;
    yield* filesBelow(root, walk, folder);
  }
}

const endOf = (found: string[], isFull: boolean, { stopped }: Walk): string => {
  if (stopped) return `\n(Stopped after ${stopped}: not everything was looked at. Name a folder further down.)`;
  if (isFull) return "\n(There is more. Narrow the path or the glob.)";
  return found.length === 0 ? "Nothing found." : "";
};

/** An error is an answer to the agent. */
const answering = async (act: () => Promise<string>) => {
  try {
    return { text: await act() };
  } catch (err) {
    return { text: `Not done: ${err instanceof Error ? err.message : String(err)}`, isError: true };
  }
};

const ABOUT_PATH = "Absolute, or from the session's folder.";
const glob = z.string().min(1).max(200).optional();

export function createFileTools() {
  return {
    read_file: defineAgentTool({
      name: "read_file",
      description: "Reads a UTF-8 text file, with line numbers.",
      input: z.object({
        path: z.string().min(1).describe(ABOUT_PATH),
        offset: z.number().int().min(1).default(1).describe("The first line."),
        limit: z.number().int().min(1).max(MAX_LINES).default(MAX_LINES).describe("How many lines."),
      }),
      execute: (input, { agent }: AgentToolContext) =>
        answering(async () => {
          const text = await readText(await locate(agent.cwd, input.path), MAX_READ_BYTES);
          if (text === null) throw new Error("this is not UTF-8 text");
          if (text === "") return "(The file is empty.)";
          const answer = answerOf(input.limit);
          let number = 0;
          for (const line of linesOf(text)) {
            if (++number < input.offset) continue;
            if (!answer.add(`${number}\t${cut(line)}`)) return `${answer.lines.join("\n")}\n(There is more. Go on with offset ${number}.)`;
          }
          if (input.offset > number) throw new Error(`the file has ${number} lines`);
          return answer.lines.join("\n");
        }),
    }),
    search_files: defineAgentTool({
      name: "search_files",
      description: `Finds lines in the UTF-8 text files below a folder, or in one file. Literal text, no regular expressions. Files over ${MAX_SEARCHED_BYTES / KIB} KiB, links and the folders ${[...SKIPPED].join(", ")} are passed over.`,
      input: z.object({
        text: z.array(z.string().min(1).max(200)).min(1).max(8).describe("A line is found when it holds any of these."),
        path: z.string().min(1).default(".").describe(ABOUT_PATH),
        glob: glob.describe("Only these files, as *.cs or src/**/*.ts, from the path."),
        ignoreCase: z.boolean().default(false),
        limit: z.number().int().min(1).max(MAX_FOUND).default(100).describe("How many lines."),
      }),
      execute: (input, { agent, signal }: AgentToolContext) =>
        answering(async () => {
          const root = await locate(agent.cwd, input.path);
          const isFile = await withFile(root, async () => true).catch(() => false);
          const inCase = (text: string) => (input.ignoreCase ? text.toLowerCase() : text);
          const wanted = input.text.map(inCase);
          const walk = newWalk(signal);
          const answer = answerOf(input.limit);
          /** Whether there was room for all of it. */
          const search = (text: string, name: string): boolean => {
            const cased = inCase(text);
            if (!wanted.some((one) => cased.includes(one))) return true;
            let number = 0;
            for (const line of linesOf(text)) {
              number += 1;
              const at = Math.min(...wanted.map((one) => inCase(line).indexOf(one)).filter((found) => found >= 0));
              if (at !== Infinity && !answer.add(`${name}:${number}\t${cut(line, at < MAX_LINE / 2 ? 0 : at - 100)}`)) return false;
            }
            return true;
          };
          if (isFile) {
            const text = await readText(root, MAX_SEARCHED_BYTES);
            if (text === null) throw new Error("this is not UTF-8 text");
            const isFull = !search(text, path.basename(root));
            return answer.lines.join("\n") + endOf(answer.lines, isFull, walk);
          }
          let isFull = false;
          for await (const name of filesBelow(root, walk)) {
            if (input.glob && !globFits(name, input.glob)) continue;
            // One that is too large, gone or locked is passed over like one that is no text.
            const text = await readText(path.join(root, name), MAX_SEARCHED_BYTES).catch(() => null);
            isFull = text !== null && !search(text, name);
            if (isFull) break;
          }
          return answer.lines.join("\n") + endOf(answer.lines, isFull, walk);
        }),
    }),
    list_files: defineAgentTool({
      name: "list_files",
      description: `Lists what is in a folder (folders end with /) or, with a glob, the files below it; that passes over links and the folders ${[...SKIPPED].join(", ")}.`,
      input: z.object({
        path: z.string().min(1).default(".").describe(ABOUT_PATH),
        glob: glob.describe("As *.cs or src/**/*.ts, from the path."),
        limit: z.number().int().min(1).max(MAX_FOUND).default(MAX_FOUND),
      }),
      execute: (input, { agent, signal }: AgentToolContext) =>
        answering(async () => {
          const root = await locate(agent.cwd, input.path);
          const walk = newWalk(signal);
          const answer = answerOf(input.limit);
          let isFull = false;
          if (input.glob === undefined) {
            for await (const entry of entriesOf(root, walk)) {
              isFull = !answer.add(entry.name + (entry.isDirectory() ? "/" : ""));
              if (isFull) break;
            }
          } else {
            for await (const name of filesBelow(root, walk)) {
              if (!globFits(name, input.glob)) continue;
              isFull = !answer.add(name);
              if (isFull) break;
            }
          }
          return answer.lines.sort().join("\n") + endOf(answer.lines, isFull, walk);
        }),
    }),
  };
}
