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
  // Text like `\\n` reads as a computer on the network, and to look for one takes seconds.
  if (named === null || /^[\\/]{2}/.test(named)) return false;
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

/** A name in SQL, also one that code puts in: `"my t"`, `main.t`, `{t}`. */
const NAME = "(?:[\\w.${}%]|\"[^\"]*\"|'[^']*'|`[^`]*`|\\[[^\\]]*\\])+";
const SQL_WRITE = new RegExp(`\\b(?:insert\\s+(?:or\\s+\\w+\\s+)?into|replace\\s+into|delete\\s+from|` +
  `update\\s+(?:or\\s+\\w+\\s+)?${NAME}(?:\\s+as\\s+${NAME})?(?:\\s+not\\s+indexed|\\s+indexed\\s+by\\s+${NAME})?\\s+set|` +
  "(?:create|drop|alter)\\s+(?:(?:unique|temp|temporary|virtual)\\s+)*(?:table|index|view|trigger)|vacuum(?!\\s+(?:\\w+\\s+)?into)|reindex|wal_checkpoint|" +
  "pragma\\s+(?:[\\w.]*(?:optimize|incremental_vacuum)|(?!(?:busy_timeout|query_only|cache_size|temp_store|mmap_size|foreign_keys)\\b)[\\w.]+\\s*=|(?:\\w+\\.)?(?:journal_mode|user_version|application_id|auto_vacuum)\\s*\\())" +
  // A word of English too, so only where a statement begins.
  "|(?:^|[;\"'`(])\\s*analyze\\b", "i");
const READ_ONLY = /\bread_?only["']?\s*[:=]\s*true|[?&](?:mode=ro|immutable=1)\b/i;
/** What `sqlite3` may be told to do to a live database. */
const SQL_READ = /^(?:select|with|explain|values|pragma|attach|detach|begin|commit|end|rollback|vacuum\s+(?:\w+\s+)?into)\b/i;

/** The call a place in code is an argument of: its name and where that begins, which argument, all of them, and where they end. */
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
  const { args, end } = argsFrom(code, open);
  const [found = "", owner = "", name = ""] = /([\w$]+\.|::)?([\w$]+)\)?\s*$/.exec(code.slice(Math.max(0, open - 100), open)) ?? [];
  // `text.replace(…)` changes a text, `os.replace(…)` a file.
  return { name: /^replace$/i.test(name) && !/^(?:os\.|::)$/.test(owner) ? "" : name, start: open - found.length, index, args, end };
}

/** What stands in the parentheses that open at `open`, and where they end. */
function argsFrom(code, open) {
  let end = open + 1;
  for (let depth = 1; end < Math.min(code.length, open + 4000); end++) {
    if (code[end] === "(") depth++;
    else if (code[end] === ")" && !--depth) break;
  }
  return { args: code.slice(open + 1, end), end: end + 1 };
}

/** Where a variable is used after `from`, until it is given something else. */
function* usesOf(code, name, from) {
  const word = `(?<![\\w$.])${name.replaceAll("$", "\\$")}(?![\\w$])`;
  for (const { index } of code.matchAll(new RegExp(word, "g"))) {
    if (index < from) continue;
    const after = index + name.length;
    const [, value] = /^\s*=(?![=>])([^;\n]*)/.exec(code.slice(after, after + 300)) ?? [];
    // `p = f"{p}-wal"` goes on with the same file; `c = connect("c.db")` does not.
    if ((value !== undefined && !new RegExp(word).test(value.replace(/"[^"{]*"|'[^'{]*'/g, ""))) || /\bas\s+$/.test(code.slice(Math.max(0, index - 10), index))) return;
    yield { index, after };
  }
}

/**
 * Whether a connection changes its database, by what is done to it: `writes` = whether the code changes any, which is the answer where
 * the connection or its SQL cannot be followed.
 */
function connectionChanges(code, { start, end }, writes, name = null) {
  const says = (method, args) => {
    if (/^(?:commit|executemany)$/.test(method)) return true;
    if (method === "pragma") return SQL_WRITE.test(`pragma ${args.replace(/^\s*["'`]/, "")}`);
    // The first argument is a text of its own, or else nobody knows what it says.
    const [first] = args.replace(/\b[rbfu]{1,2}(?=["'])/gi, "").replace(/"""[\s\S]*?"""|'''[\s\S]*?'''|"[^"]*"|'[^']*'|`[^`]*`/g, "").split(",");
    return SQL_WRITE.test(args) || (Boolean(first.trim()) && !/^(?:close|backup|cursor|fetch\w*)$/.test(method) && writes);
  };
  if (name === null) {
    const chained = /^\s*\.\s*([\w$]+)\s*\(/.exec(code.slice(end, end + 100));
    const line = code.slice(Math.max(code.lastIndexOf("\n", start - 1), code.lastIndexOf(";", start - 1), start - 300) + 1, start);
    const [, set, way = ""] = /(?:^|[\s"'(])([\w$]+)\s*(?::\s*[\w.]+\s*)?=(?![=>])((?:[\w$.:\s(]|require\([^)]*\))*)$/.exec(line) ?? [];
    const [given = "", as] = /^\)*\s*as\s+(\w+)/.exec(code.slice(end, end + 60)) ?? [];
    if (chained && chained[1] !== "cursor") return says(chained[1], argsFrom(code, end + chained[0].length - 1).args);
    // Handed to a function first, it may be used there.
    name = as ?? (/[\w$]\(/.test(way.replace(/\b(?:closing|require)\(/g, "")) ? undefined : set);
    if (!name) return writes;
    end += given.length;
  }
  for (const { index, after } of usesOf(code, name, end)) {
    const [whole, method] = /^\s*\.\s*([\w$]+)\s*\(/.exec(code.slice(after, after + 100)) ?? [];
    if (!whole) {
      // As an argument it goes where it cannot be followed, or `backup` fills it.
      const call = /^\s*[,)]/.test(code.slice(after, after + 20)) ? callAround(code, index) : null;
      if (call && !/^(?:print|closing|close|str|repr|log)$/.test(call.name) && (writes || /^backup$/.test(call.name))) return true;
      continue;
    }
    const { args, end: over } = argsFrom(code, after + whole.length - 1);
    if (says(method, args)) return true;
    if (method === "cursor") {
      const next = /^\s*\.\s*([\w$]+)\s*\(/.exec(code.slice(over, over + 100));
      if (next && says(next[1], argsFrom(code, over + next[0].length - 1).args)) return true;
      const [, cursor] = /([\w$]+)\s*=\s*$/.exec(code.slice(Math.max(0, index - 60), index)) ?? [];
      if (cursor && cursor !== name && connectionChanges(code, { start: index, end: over }, writes, cursor)) return true;
    }
  }
  return false;
}

const CHANGES = /^(?:unlink|rm|rmdir|rmtree|remove|truncate|writeFile|appendFile|createWriteStream|WriteAll\w+|AppendAll\w+|OpenWrite|CreateText|AppendText|Delete)(?:Sync)?$/i;
const MOVES = /^(?:rename|renames|replace|move)(?:Sync)?$/i;
/** Take a folder with all that is in it. */
const TREES = /^(?:rm|rmdir|rmtree|Delete)(?:Sync)?$/i;
const COPIES = /^(?:copy|copy2|copyFile|copytree|cp)(?:Sync)?$/i;
const OPENS = /^(?:connect|Database|DatabaseSync)$/;
/** Give a path back for the one they are given. */
const PATHS = /^(?:join|resolve|normalize|abspath|realpath|expanduser|fspath|str|String|\w*Path)$/;
/** What a `Path` does to its file. With two arguments `replace` is that of a text. */
const METHOD = /^\s*\.\s*(?:write_\w+|unlink|touch|rename|open\(\s*["'][wax]|replace\([^,)]*\))/;

/**
 * Whether what is done at one place in code, to a live path or a variable that holds one, changes it. `writes` = the code changes some
 * database. `isFolder` = the path is no live data itself but holds some.
 */
function changes(code, at, end, writes, isFolder) {
  const before = code.slice(Math.max(0, at - 60), at);
  if (!isFolder && /(?:\binto|\.(?:backup|save|output|once|clone)(?:\s+main)?)\s+["']?(?:file:)?$/i.test(before)) return true;
  if (!isFolder && /\battach\s+(?:database\s+)?["']?(?:file:)?$/i.test(before)) return writes && !READ_ONLY.test(code.slice(end, end + 40));
  for (let call = callAround(code, at); call; call = call.index === 0 && PATHS.test(call.name) ? callAround(code, call.start) : null) {
    const { name, index, args } = call;
    if (isFolder ? index === 0 && (TREES.test(name) || MOVES.test(name)) : (index === 0 && CHANGES.test(name)) || (index < 2 && MOVES.test(name)) || (index === 1 && COPIES.test(name)) || /^backup$/.test(name)) return true;
    if (isFolder) continue;
    if (OPENS.test(name) && !READ_ONLY.test(args) && connectionChanges(code, call, writes)) return true;
    if (index === 0 && /^open(?:Sync)?$/i.test(name) && /,\s*(?:mode\s*=\s*|flags\s*:\s*)?["'](?:[rb]*[wax][bt+x]*|[rb]+\+b?)["']/.test(args)) return true;
    if (/Path$/.test(name) && METHOD.test(code.slice(call.end, call.end + 40))) return true;
  }
  return false;
}

/** The places in code that name a path: each text in quotes that may be one, and the names of the live data wherever they stand. */
function* pathsIn(code, isInside) {
  const known = /(?:knowledge|pas|paseo|ledger)\.db|paseo-atom-git/i;
  // Within the live data any text may name a file of it.
  for (const { index, 0: { length }, 2: text } of code.matchAll(/(["'`])([^"'`\n]{1,300})\1/g))
    if (isInside || known.test(text) || /^(?:[a-z]:|[\\/~]|\.\.?[\\/]|file:)/i.test(text)) yield { at: index + 1, end: index + length - 1 };
  for (const { index } of code.matchAll(new RegExp(known, "gi"))) {
    let at = index;
    while (at > 0 && index - at < 300 && !/[\s"'`()<>|;,=]/.test(code[at - 1])) at--;
    yield { at, end: index + /^[^\s"'`()<>|;,=?]*/.exec(code.slice(index, index + 300))[0].length };
  }
}

/** Whether code in a command changes live data: Python, Node, .NET, or the SQL of `sqlite3`. */
function codeChanges(text, cwd) {
  const code = text.replace(/\\(["'`])/g, "$1");
  const writes = SQL_WRITE.test(code) || /\.(?:commit|executemany)\s*\(/.test(code);
  const [, folder] = /\bchdir\(\s*r?["']([^"']+)["']/.exec(code) ?? [];
  if (folder) cwd = absolute(folder, cwd);
  for (const { at, end } of pathsIn(code, cwd !== null && isLive(".", cwd))) {
    const file = code.slice(at, end).replace(/\\\\/g, "\\").replace(/(?<=.{4})\?.*$/, "");
    const isFolder = !isLive(file, cwd);
    if (isFolder && !isLive(file, cwd, true)) continue;
    if (changes(code, at, end, writes, isFolder)) return true;
    // `const db = "…"`, `db = Path("…")`, `for f in ["…"`: what is done to the variable is done to the file.
    const line = code.slice(Math.max(code.lastIndexOf("\n", at - 1), code.lastIndexOf(";", at - 1), at - 300) + 1, at);
    const [, set, each] = /([\w$]+)\s*=\s*(?:[\w$.]+\s*\(\s*)*[a-z]{0,2}["'`]?$|\bfor\s*\(?\s*(?:(?:const|let|var)\s+)?(\w+)\s+(?:in|of)\s[^;]*$/i.exec(line) ?? [];
    const name = set ?? each;
    if (!name) continue;
    for (const { index, after } of usesOf(code, name, end)) if (changes(code, index, after, writes, isFolder) || (!isFolder && METHOD.test(code.slice(after, after + 40)))) return true;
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
/** Commands of Git that also change: whether what they are given only reads. A word without `-` is what is made or removed, unless the call lists. */
const lists = (options, listing) => (args) => args.every((arg) => (arg.startsWith("-") ? options.test(arg) : args.some((other) => listing.test(other))));
const LISTING = "contains|no-contains|merged|no-merged|points-at";
const GIT_LISTS = {
  branch: lists(new RegExp(`^(?:-[avrl]+|--(?:all|remotes|verbose|list|show-current|${LISTING}|sort|format|color|no-color|column|ignore-case)(?:=.*)?)$`), new RegExp(`^(?:-[avr]*l[avr]*|--(?:list|${LISTING})(?:=.*)?)$`)),
  tag: lists(new RegExp(`^(?:-l|-n\\d*|--(?:list|${LISTING}|sort|format|column)(?:=.*)?)$`), new RegExp(`^(?:-l|-n\\d*|--(?:list|${LISTING})(?:=.*)?)$`)),
  config: (args) => args.length > 0 && args.every((arg) => !arg.startsWith("-") || /^(?:-[lz]|--(?:list|get|get-all|get-regexp|get-urlmatch|local|global|system|worktree|show-origin|show-scope|name-only|null|includes|type=.*|default=.*))$/.test(arg)) &&
    (/^(?:get|list)$/.test(args.find((arg) => !arg.startsWith("-"))) || args.some((arg) => /^(?:-l|--list|--get.*)$/.test(arg))),
  remote: (args) => args.every((arg) => !arg.startsWith("-") || /^(?:-v|-n|--verbose|--all|--push)$/.test(arg)) && /^(?:show|get-url|undefined)$/.test(args.find((arg) => !arg.startsWith("-"))),
  stash: ([does]) => /^(?:list|show)$/.test(does),
  worktree: ([does]) => does === "list",
  reflog: (args) => !args.some((arg) => /^(?:expire|delete|drop|write)$/.test(arg)),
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
  const [does, ...given] = args;
  if (!does) return false;
  // What is read may be written to a file: `diff --output=…`, `archive -o …`.
  if (given.some((arg, i) => isLive(/^(?:--output=|-o(?=.))(.+)$/.exec(arg)?.[1] ?? (/^(?:--output|-o)$/.test(given[i - 1]) ? arg : null), folder))) return true;
  return GIT_READS.test(does) ? given.includes("--lost-found") : !(Object.hasOwn(GIT_LISTS, does) && GIT_LISTS[does](given));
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
  const statements = sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|^\s*\..*$/gm, "").replace(/'[^']*'|"[^"]*"/g, "''").split(";");
  return !rest.length || SQL_WRITE.test(sql) || statements.some((one) => one.trim() && !SQL_READ.test(one.trim())) || /^\s*\.(?:restore|import|read|recover|shell|system)\b/m.test(sql);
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
