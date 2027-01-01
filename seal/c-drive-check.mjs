// Says what is new or has grown on the boot drive since the last run: `node seal/c-drive-check.mjs`. It sees the result of a write, so
// also those `boot-drive.mjs` cannot refuse. It deletes nothing, and it cannot know who wrote a file.
// It looks at the places below and nowhere else, and follows no link or junction. Its only file is its state, never on C:.
// What grows by as much as is deleted beside it, in the same line of the report, goes unseen.

import { readFileSync, realpathSync } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { replaceFile } from "../server/replace-file.ts";

/** Windows' own at the root: what changes there is not left behind by an agent, or is too much to read. */
const WINDOWS = /^(?:\$.*|Windows|Program Files.*|ProgramData|Users|PerfLogs|Recovery|System Volume Information|(?:pagefile|swapfile|hiberfil)\.sys|DumpStack\.log.*)$/i;
const LINES = 15;

export const placesOf = (home) => [
  { dir: "C:\\", skip: WINDOWS },
  ...["Desktop", "Documents", "Downloads", "AppData/Local/Temp",
    // Caches and data of the agents and their tools.
    "AppData/Local/uv/cache", "AppData/Local/npm-cache", "AppData/Local/pip", "AppData/Local/agy", "AppData/Local/OpenAI", "AppData/Local/claude-cli-nodejs",
    "AppData/Local/cursor-agent", ".nuget", ".cache", ".local/share/opencode"].map((at) => ({ dir: path.join(home, at) })),
];

const isGone = (error) => error.code === "ENOENT";

/** Everything under a folder: `[bytes, files, newest change]`. Many folders at once, as each waits for the disk. */
async function measure(top, problems) {
  const sum = [0, 0, 0];
  const add = async (file) => {
    const { size, mtimeMs } = await lstat(file);
    sum[0] += size;
    sum[1] += 1;
    sum[2] = Math.max(sum[2], Math.round(mtimeMs));
  };
  const visit = async (dir) => {
    const entries = await readdir(dir, { withFileTypes: true });
    await Promise.all(entries.filter((entry) => !entry.isSymbolicLink()).map((entry) => {
      const at = path.join(dir, entry.name);
      return (entry.isDirectory() ? visit(at) : add(at)).catch((error) => { if (!isGone(error)) problems.push(at); });
    }));
  };
  await (top.isDirectory ? visit(top.at) : add(top.at)).catch((error) => { if (!isGone(error)) problems.push(top.at); });
  return sum;
}

/** What lies directly in a place, each with all that is under it. `null` = the place cannot be read, or a link leads elsewhere. */
async function look({ dir, skip }, problems) {
  try {
    if (realpathSync.native(dir).toLowerCase() !== path.resolve(dir).toLowerCase()) return null;
    const entries = (await readdir(dir, { withFileTypes: true })).filter((entry) => !entry.isSymbolicLink() && !skip?.test(entry.name));
    const found = {};
    // One after the other: a place can hold ten thousand folders.
    for (let from = 0; from < entries.length; from += 64) {
      await Promise.all(entries.slice(from, from + 64).map(async (entry) => {
        found[entry.name] = await measure({ at: path.join(dir, entry.name), isDirectory: entry.isDirectory() }, problems);
      }));
    }
    return found;
  } catch (error) {
    if (isGone(error)) return {};
    problems.push(dir);
    return null;
  }
}

/** `places` = what each holds now; `changes` = what is new or has more bytes or files than in `before`, the largest growth first. */
export async function check(places, before) {
  const problems = [], skipped = [], now = {};
  await Promise.all(places.map(async (place) => {
    const found = await look(place, problems);
    if (found) now[place.dir] = found;
    else {
      skipped.push(place.dir);
      // Kept, or all of it would be new when the place can be read again.
      if (before?.[place.dir]) now[place.dir] = before[place.dir];
    }
  }));
  const changes = places.flatMap(({ dir }) => !before?.[dir] || skipped.includes(dir) ? [] : Object.entries(now[dir]).flatMap(([name, [bytes, files, newest]]) => {
    const old = Object.hasOwn(before[dir], name) ? before[dir][name] : null;
    if (old && bytes <= old[0] && files <= old[1]) return [];
    return [{ place: dir, path: path.join(dir, name), isNew: !old, bytes, files, newest, grown: bytes - (old?.[0] ?? 0) }];
  })).sort((a, b) => b.grown - a.grown);
  return { now, changes, problems, skipped };
}

const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
/** More files can hold fewer bytes than before. */
const change = (bytes) => `${bytes < 0 ? "" : "+"}${mb(bytes)}`;
const when = (ms) => ms ? new Date(ms).toLocaleString("sv-SE").slice(0, 16) : "no file";

export function report({ now, changes, problems, skipped }, since, places) {
  const lines = [since ? `C: since ${when(since)}: ${changes.length} new or grown` : "First run: nothing to compare with yet."];
  for (const { dir } of places) {
    const held = Object.values(now[dir] ?? {});
    const here = changes.filter(({ place }) => place === dir);
    if (skipped.includes(dir)) lines.push(`${dir}: not looked at, it cannot be read or is a link`);
    else if (here.length || held.length) lines.push(`${dir}: ${mb(held.reduce((sum, [bytes]) => sum + bytes, 0))} in all${here.length ? `, ${here.length} new or grown` : ""}`);
    for (const { path: at, isNew, bytes, files, newest, grown } of here.slice(0, LINES)) {
      lines.push(`  ${isNew ? "new  " : "grown"} ${change(grown)} (now ${mb(bytes)}, ${files} files, last change ${when(newest)}) ${at}`);
    }
    if (here.length > LINES) lines.push(`  and ${here.length - LINES} more, ${change(here.slice(LINES).reduce((sum, { grown }) => sum + grown, 0))}`);
  }
  if (problems.length) lines.push(`Could not be read: ${problems.length}, for example ${problems[0]}`);
  lines.push("Who wrote these files is not known: programs of the user write there too. Nothing was deleted.");
  return lines.join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const started = Date.now();
  // `--place`, as often as needed, takes the place of the list.
  const { values } = parseArgs({ options: { state: { type: "string" }, place: { type: "string", multiple: true } } });
  const paseoHome = process.env.PASEO_HOME?.trim() || path.join(homedir(), ".paseo");
  const places = values.place?.map((dir) => ({ dir: path.resolve(dir) })) ?? placesOf(homedir());
  try {
    // The folder has to be there: it may be a junction, which only its real path tells.
    const file = path.resolve(values.state ?? path.join(paseoHome, "plugin-data", "model-router", "c-drive-check.json"));
    const folder = realpathSync.native(path.dirname(file));
    if (/^c:/i.test(folder)) throw new Error(`the state would be on C: (${folder}); name another file with --state`);
    let saved = null;
    try {
      saved = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      if (!isGone(error)) throw new Error(`${file} cannot be read (${error.message}); delete it to begin anew`);
    }
    const result = await check(places, saved?.places);
    console.log(report(result, saved?.at, places));
    await replaceFile(file, JSON.stringify({ at: started, places: result.now }));
    console.log(`${((Date.now() - started) / 1000).toFixed(1)} s, state in ${path.join(folder, path.basename(file))}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
