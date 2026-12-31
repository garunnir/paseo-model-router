// The live databases of Paseo, its plugins and the usage ledger, and the Git backup of Atom: a session changes them by the tools
// made for it, never by a file tool or a command. Reading them is free, and so is all that is done to a copy elsewhere.
// It judges what a call says, as `boot-drive.mjs` does, whose reading of commands it shares. Let through: what a script file or a
// program does by itself, paths put together in code, `-EncodedCommand`, and OpenCode, which has no hook.

import { homedir } from "node:os";
import path from "node:path/win32";
import { absolute, physical, plain, written } from "./boot-drive.mjs";

const seen = new Map();
/** Where a file really is. Asked once for each: a slow hook would let the call through. */
function real(file) {
  if (!seen.has(file)) seen.set(file, physical(path.resolve(file)).toLowerCase());
  return seen.get(file);
}

/** What `find` answers the first time: a hook lives for one call. */
const once = (find) => {
  let found;
  return () => (found ??= find());
};

/** `<file>*` of each database: `-wal`, `-shm`, `-journal` and the copies Paseo's plugins keep beside it. */
const databases = once(() => {
  // Not PASEO_HOME: a trial Paseo has a home of its own, which is nobody's live data.
  const home = path.join(homedir(), ".paseo");
  return [
    path.join(home, "paseo.db"),
    path.join(home, "plugin-data", "atom", "knowledge.db"),
    path.join(home, "plugin-data", "pas", "pas.db"),
    process.env.PAS_USAGE_LEDGER?.trim() || "Z:\\Work\\tools\\usage-ledger\\ledger.db",
    "Z:\\Work\\tools\\usage-ledger\\ledger.db",
  ].map(real);
});

/** As `backupRepo` of paseo-atom, `server/backup/repo.ts`, names it. The usual one counts also when another is set. */
const repositories = once(() => ["Z:\\Work\\backups\\paseo-atom-git", process.env.ATOM_BACKUP_REPO?.trim()].filter((repo) => repo && repo !== "off").map(real));

const asPattern = (glob) => new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^\\\\]*").replaceAll("?", "[^\\\\]")}$`);
const isIn = (file, folder) => file === folder || file.startsWith(folder.endsWith("\\") ? folder : `${folder}\\`);

/** Whether a path names live data. `whole` = what holds it counts too: who deletes or moves a folder takes what is in it along. */
function isLive(target, cwd, whole = false) {
  if (typeof target !== "string" || !target) return false;
  const named = absolute(target.replace(/^file:(?:\/\/(?=\/))?\/?(?=\/?[a-z]:)/i, "").replace(/^\/(?=[a-z]:)/i, ""), cwd);
  if (named === null) return false;
  const file = real(named);
  const [dbs, repos] = [databases(), repositories()];
  if (dbs.some((db) => file.startsWith(db)) || repos.some((repo) => isIn(file, repo))) return true;
  const holds = (test) => [...dbs, ...repos].some((live) => {
    for (let folder = path.dirname(live); ; folder = path.dirname(folder)) {
      if (test(folder)) return true;
      if (path.dirname(folder) === folder) return false;
    }
  });
  if (/[*?]/.test(file)) {
    const pattern = asPattern(file);
    return dbs.some((db) => ["", "-wal", "-shm", "-journal", ".bak-v1"].some((end) => pattern.test(db + end))) || (whole && (repos.some((repo) => pattern.test(repo)) || holds((folder) => pattern.test(folder))));
  }
  return whole && holds((folder) => folder === file);
}

const SQL_WRITE = new RegExp("\\b(?:insert\\s+(?:or\\s+\\w+\\s+)?into|replace\\s+into|update\\s+(?:or\\s+\\w+\\s+)?[\\w.\"'`[\\]]+\\s+set|delete\\s+from|" +
  "(?:create|drop|alter)\\s+(?:(?:unique|temp|temporary|virtual)\\s+)*(?:table|index|view|trigger)|vacuum(?!\\s+(?:\\w+\\s+)?into)|reindex|wal_checkpoint|" +
  "pragma\\s+(?!(?:busy_timeout|query_only|cache_size|temp_store|mmap_size|foreign_keys)\\b)[\\w.]+\\s*=)", "i");
const READ_ONLY = /\bread_?only["']?\s*[:=]\s*true|[?&](?:mode=ro|immutable=1)\b/i;

/** The call a place in code is an argument of: its name, which argument, all of them, and what follows the call. */
function callAround(code, at) {
  let depth = 0, index = 0, open = at - 1;
  for (const stop = Math.max(0, at - 2000); ; open--) {
    if (open < stop || code[open] === ";") return null;
    if (/[)\]}]/.test(code[open])) depth++;
    else if (/[([{]/.test(code[open])) {
      if (depth) depth--;
      else if (code[open] === "(") break;
    } else if (code[open] === "," && !depth) index++;
  }
  let close = open + 1;
  for (depth = 1; close < Math.min(code.length, at + 2000); close++) {
    if (code[close] === "(") depth++;
    else if (code[close] === ")" && !--depth) break;
  }
  const [, owner = "", name = ""] = /([\w$]+\.|::)?([\w$]+)\)?\s*$/.exec(code.slice(Math.max(0, open - 100), open)) ?? [];
  // `text.replace(…)` changes a text, `os.replace(…)` a file.
  return { name: /^replace$/i.test(name) && !/^(?:os\.|::)$/.test(owner) ? "" : name, index, args: code.slice(open + 1, close), next: code.slice(close + 1, close + 40) };
}

const CHANGES = /^(?:unlink|rm|rmdir|rmtree|remove|truncate|writeFile|appendFile|createWriteStream|rename|renames|replace|move|WriteAll\w+|AppendAll\w+|Delete|backup)(?:Sync)?$/i;
const COPIES = /^(?:copy|copy2|copyFile|copytree|cp)(?:Sync)?$/i;
const OPENS = /^(?:connect|Database|DatabaseSync)$/;
const METHOD = /^\s*\.\s*(?:write_\w+|unlink|touch|rename|replace|open\(\s*["'][wax])/;

/** Whether what is done at one place in code, to a live path or a variable that holds one, changes it. `writes` = the code changes some database. */
function changes(code, at, end, writes) {
  const before = code.slice(Math.max(0, at - 60), at);
  if (/(?:\binto|\.(?:backup|save|output|once|clone)(?:\s+main)?)\s+["']?(?:file:)?$/i.test(before)) return true;
  if (/\battach\s+(?:database\s+)?["']?(?:file:)?$/i.test(before)) return writes && !READ_ONLY.test(code.slice(end, end + 40));
  const call = callAround(code, at);
  if (!call) return false;
  const { name, index, args, next } = call;
  return CHANGES.test(name) || (COPIES.test(name) && index > 0) || (OPENS.test(name) && writes && !READ_ONLY.test(args)) ||
    (/^open(?:Sync)?$/.test(name) && /,\s*(?:mode\s*=\s*|flags\s*:\s*)?["'](?:[rb]*[wax][bt+x]*|[rb]+\+b?)["']/.test(args)) || (/Path$/.test(name) && METHOD.test(next));
}

/** Whether code in a command changes live data: Python, Node, .NET, or the SQL of `sqlite3`. */
function codeChanges(text, cwd) {
  const code = text.replace(/\\(["'`])/g, "$1");
  const writes = SQL_WRITE.test(code) || /\.(?:commit|executemany)\s*\(/.test(code);
  for (const { index } of code.matchAll(/(?:knowledge|pas|paseo|ledger)\.db|paseo-atom-git/gi)) {
    let at = index;
    while (at > 0 && index - at < 300 && !/[\s"'`()<>|;,=]/.test(code[at - 1])) at--;
    const end = index + /^[^\s"'`()<>|;,=?]*/.exec(code.slice(index, index + 300))[0].length;
    if (!isLive(code.slice(at, end), cwd)) continue;
    if (changes(code, at, end, writes)) return true;
    // `const db = "…"`, `db = Path("…")`, `for f in ["…"`: what is done to the variable is done to the file.
    const line = code.slice(Math.max(code.lastIndexOf("\n", at - 1), code.lastIndexOf(";", at - 1), at - 300) + 1, at);
    const [, set, each] = /([\w$]+)\s*=\s*(?:[\w$.]+\s*\(\s*)*[a-z]{0,2}["'`]?$|\bfor\s*\(?\s*(?:(?:const|let|var)\s+)?(\w+)\s+(?:in|of)\s[^;]*$/i.exec(line) ?? [];
    const name = set ?? each;
    if (!name) continue;
    for (const used of code.matchAll(new RegExp(`(?<![\\w$.])${name.replaceAll("$", "\\$")}(?![\\w$])`, "g"))) {
      const after = used.index + name.length;
      if (used.index > at && (changes(code, used.index, after, writes) || METHOD.test(code.slice(after, after + 40)))) return true;
    }
  }
  return false;
}

/** Puts in what the line itself gives a variable: `DB=…; rm $DB`. */
function filled(line) {
  const values = new Map([["paseo_home", process.env.PASEO_HOME?.trim() || path.join(homedir(), ".paseo")]]);
  const fill = (text) => text.replace(/\$(?:\{(\w+)\}|(\w+)(?![\w:]|\s*=[^=]))/g, (token, braced, bare) => values.get((braced ?? bare).toLowerCase()) ?? token);
  for (const [, name, value] of line.matchAll(/(?:^|[\s;&({])(?:export\s+|\$)?(\w+)\s*=\s*("[^"\n]*"|'[^'\n]*'|[^\s;&|"'()]+)/g))
    values.set(name.toLowerCase(), fill(value.replace(/^(["'])(.*)\1$/s, "$2")));
  return fill(line);
}

const DELETES = /^(?:rm|del|erase|rmdir|rd|ri|unlink|shred|truncate|remove-item|clear-content|clc|clear-item|rename-item|rni|ren|rename|mv|mi|move|move-item)$/;
const COPIERS = /^(?:cp|copy|cpi|copy-item|mv|move|mi|move-item|xcopy|robocopy)$/;
const INTERPRETER = /^(?:python[\d.]*|py|pythonw|node|bun|deno|tsx|ruby|perl)$/;
const GIT_READS = /^(?:log|show|diff|status|ls-files|ls-tree|cat-file|rev-parse|rev-list|blame|grep|shortlog|describe|for-each-ref|show-ref|name-rev|merge-base|diff-tree|count-objects|fsck|archive|clone|help|version)$/;
/** Commands of Git that read only when they are given nothing else. */
const GIT_LISTS = {
  branch: /^(?:-[avr]+|--(?:list|all|show-current|contains|verbose).*)$/, tag: /^(?:-l|-n\d*|--list|--contains)$/, config: /^(?:-l|--list|--get.*|get|list)$/,
  remote: /^(?:-v|show|get-url)$/, stash: /^(?:list|show)$/, reflog: /^(?:show|-.*)$/, worktree: /^list$/,
};

const operandsOf = (args) => args.flatMap((arg) => arg.split(",")).map((arg) => plain(arg).replace(/^-[a-z]+:(?=.)/i, "")).filter((arg) => arg && !/^(?:-|\$_|\/[a-z]$|\{\}$)/i.test(arg));

function gitChanges(args, cwd) {
  let folder = cwd;
  const named = [];
  for (; args[0]?.startsWith("-"); args = args.slice(/^(?:-[Cc]|--(?:git-dir|work-tree|namespace|config-env))$/.test(args[0]) ? 2 : 1)) {
    if (args[0] === "-C") folder = absolute(args[1] ?? ".", folder);
    else if (/^--(?:git-dir|work-tree)/.test(args[0])) named.push(args[0].split("=")[1] ?? args[1]);
  }
  if (![folder && ".", ...named].some((repo) => isLive(repo, folder))) return false;
  const [does, first] = args;
  if (!does || GIT_READS.test(does)) return false;
  return !(Object.hasOwn(GIT_LISTS, does) && (first === undefined ? does !== "stash" : GIT_LISTS[does].test(first)));
}

function sqliteChanges(args, cwd) {
  const isReadOnly = args.some((arg) => /^--?readonly$/.test(arg));
  const words = args.map(plain);
  // The options that take a value, by `sqlite3 -help`; `-cmd` is one more thing to run.
  const loose = words.filter((arg, i) => !arg.startsWith("-") && !/^--?(?:cmd|init|separator|newline|nullvalue|maxsize|mmap|vfs|lookaside|pagecache)$/.test(words[i - 1] ?? ""));
  const [db, ...rest] = loose;
  const sql = [...rest, ...words.filter((_, i) => /^--?cmd$/.test(words[i - 1] ?? ""))].join(";\n");
  if (codeChanges(sql, cwd)) return true;
  if (isReadOnly || !db || READ_ONLY.test(db) || !isLive(db.replace(/\?.*$/, ""), cwd)) return false;
  // Without SQL it reads what comes from a pipe, which is not seen here.
  return !rest.length || SQL_WRITE.test(sql) || /^\s*\.(?:restore|import|read|recover|shell|system)\b/m.test(sql);
}

/** Whether one command changes live data in a way that `written` does not name as a target. `before` = the one ahead of it, maybe in a pipe. */
function commandChanges({ cmd, args, cwd }, before) {
  if (cmd === "git") return gitChanges(args.map(plain), cwd);
  if (cmd === "sqlite3") return sqliteChanges(args, cwd);
  if (cmd === "dd") return args.some((arg) => arg.startsWith("of=") && isLive(plain(arg.slice(3)), cwd));
  if (args.some((arg) => /^-(?:whatif|wi)$/i.test(arg))) return false;
  const operands = operandsOf(args);
  if (COPIERS.test(cmd) && operands.length > 1) {
    const isNamed = args.findIndex((arg) => /^(?:-t|--target-directory|-dest\w*)$/i.test(arg));
    const to = isNamed >= 0 ? plain(args[isNamed + 1] ?? "") : cmd === "robocopy" ? operands[1] : operands.at(-1);
    const from = cmd === "robocopy" ? (operands.length > 2 ? operands.slice(2) : ["*"]) : operands.filter((file) => file !== to);
    // Into the folder of a database, under its name.
    if (from.some((file) => isLive(`${to}/${path.basename(file)}`, cwd))) return true;
    if (/^(?:robo|x?copy$|c)/.test(cmd)) return false;
    // What is moved away is gone from its place; where it goes to is a target.
    return from.some((file) => isLive(file, cwd, true));
  }
  if (!DELETES.test(cmd)) return false;
  if (operands.length) return operands.some((file) => isLive(file, cwd, true));
  // `ls … | Remove-Item`: a filter leaves of a folder only what it names.
  const isFiltered = before?.args.some((arg) => /^-(?:filter|include|i?name)/i.test(arg));
  return Boolean(before) && operandsOf(before.args).some((file) => isLive(file, before.cwd, !isFiltered));
}

export const LIVE_DATA = "[live-data] This would change live data: a database of Paseo, Atom, PAS or the usage ledger, or the Git backup of Atom. " +
  "Change knowledge with the knowledge_* tools and cards with pas_work; the rest is written by its own program alone. " +
  "To look, open it read-only: `sqlite3 -readonly`, `file:<path>?mode=ro`, `readOnly: true`; in the backup git log, show and diff. " +
  "To try a change, copy it to Z:\\Temp and work on the copy.";

/** `provider` as the hook is started with it. */
export function liveWrite(call, provider) {
  let line = "", before = null;
  for (const item of written(call, provider, filled)) {
    if (item.line !== undefined) {
      line = item.line;
      if (/\]::/.test(line) && codeChanges(line, item.cwd)) return true;
    } else if (item.cmd === undefined) {
      if (isLive(typeof item.target === "string" ? plain(item.target) : item.target, item.cwd)) return true;
    } else {
      if (commandChanges(item, before) || (INTERPRETER.test(item.cmd) && codeChanges(line, item.cwd))) return true;
      if (item.cmd !== "xargs") before = item;
    }
  }
  return false;
}
