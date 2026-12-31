import { realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path/win32";

// A file and even its parents may not exist yet. Resolve both directions of a junction.
export function physical(file) {
  let parent = file;
  while (true) {
    try {
      return path.join(realpathSync.native(parent), path.relative(parent, file));
    } catch {
      if (path.dirname(parent) === parent) return file;
      parent = path.dirname(parent);
    }
  }
}

/** What stood in quotes, so that it is not taken for syntax: `"`, a `-` that begins a word, and a comma. `plain` gives the text back.
 *  A command in quotes, `"$(…)"`, is put aside by its number between U+0004 and U+0005. */
const HELD = "\u0001", DASH = "\u0002", COMMA = "\u0003";
export const plain = (text) => text.replace(/\u0004\d+\u0005/g, "$()").replaceAll(HELD, '"').replaceAll(DASH, "-").replaceAll(COMMA, ",");

/** The path as Node reads it; null = it hangs on a variable only the shell knows. A bare `$name` counts only when shells set it. */
export function absolute(target, cwd) {
  const expanded = plain(target)
    .replace(/^(?:%(\w+)%|\$\{?env:(\w+)\}?|\$\{?(HOME|USERPROFILE|LOCALAPPDATA|APPDATA|TEMP|TMP)\}?|~)(?=[\\/]|$)/i, (token, cmd, ps, bare) => {
      const name = (cmd || ps || bare || "HOME").toUpperCase();
      return (name === "HOME" ? homedir() : process.env[name]) || token;
    })
    .replace(/^\/tmp(?=\/|$)/, () => tmpdir())
    .replace(/^\/(?:mnt\/)?([a-z])(?=\/|$)/i, "$1:/").replace(/^\\\\\?\\/, "");
  if (/^[$%]/.test(expanded) || (cwd === null && !path.isAbsolute(expanded))) return null;
  return path.resolve(cwd ?? "", expanded);
}

function onBootDrive(target, cwd) {
  if (typeof target !== "string" || !target || /^(?:-|nul|\/dev\/.*|\$null)$/i.test(target)) return false;
  const named = absolute(target, cwd);
  if (named === null) return false;
  const file = physical(named);
  if (!/^c:[\\/]/i.test(file)) return false;
  return ![process.env.TEMP, process.env.TMP, tmpdir()].filter(Boolean).some((temp) => {
    const rel = path.relative(physical(path.resolve(temp)), file);
    return !path.isAbsolute(rel) && !/^\.\.(?:\\|$)/.test(rel);
  });
}

/** The options of `git clone` and `git worktree add` whose value is the next word (git's own `-h`). */
const GIT_VALUES = /^(?:-[bBcjou]|--(?:branch|config|depth|filter|jobs|origin|reason|reference|reference-if-able|template|revision|upload-pack|shallow-since|shallow-exclude|separate-git-dir|ref-format|server-option|bundle-uri))$/;

/**
 * The cmdlets that write files or change the folder, with their parameters as `Get-Command` gives them. `order` = those a word without a
 * name goes to. A name may be cut short as long as it stays the only one, so all of them count.
 */
const CMDLETS = {
  "out-file": { order: ["filepath", "encoding"], values: "literalpath width inputobject", switches: "append force noclobber nonewline" },
  "tee-object": { order: ["filepath"], values: "inputobject literalpath variable", switches: "append" },
  "set-content": { order: ["path", "value"], values: "literalpath filter include exclude credential encoding stream", switches: "passthru force nonewline" },
  "add-content": { order: ["path", "value"], values: "literalpath filter include exclude credential encoding stream", switches: "passthru force nonewline" },
  "new-item": { order: ["path"], values: "name itemtype value credential", switches: "force" },
  "copy-item": { order: ["path", "destination"], values: "literalpath filter include exclude credential fromsession tosession", switches: "container force recurse passthru" },
  "move-item": { order: ["path", "destination"], values: "literalpath filter include exclude credential", switches: "force passthru" },
  "expand-archive": { order: ["path", "destinationpath"], values: "literalpath", switches: "force" },
  "set-location": { order: ["path"], values: "literalpath stackname", switches: "passthru" },
  "push-location": { order: ["path"], values: "literalpath stackname", switches: "passthru" },
  "pop-location": { order: [], values: "stackname", switches: "passthru" },
};
CMDLETS.mkdir = { order: ["path"], values: "name value credential", switches: "force" };
const COMMON_VALUES = "erroraction warningaction informationaction errorvariable warningvariable informationvariable outvariable outbuffer pipelinevariable";
const COMMON_SWITCHES = "verbose debug whatif confirm usetransaction";
const PARAMETER_ALIASES = {
  pspath: "literalpath", nooverwrite: "noclobber", vb: "verbose", db: "debug", ea: "erroraction", wa: "warningaction",
  infa: "informationaction", ev: "errorvariable", wv: "warningvariable", iv: "informationvariable", ov: "outvariable",
  ob: "outbuffer", pv: "pipelinevariable", wi: "whatif", cf: "confirm", usetx: "usetransaction", type: "itemtype",
  target: "value", lp: "literalpath",
};
const CMDLET_ALIASES = { sc: "set-content", ac: "add-content", ni: "new-item", cpi: "copy-item", mi: "move-item", sl: "set-location" };
/** Names that Bash, cmd and PowerShell share: a parameter only PowerShell has tells them apart. */
const SHARED_NAMES = { cp: "copy-item", copy: "copy-item", mv: "move-item", move: "move-item", tee: "tee-object", mkdir: "mkdir", md: "mkdir" };

/**
 * The full name of a parameter of a cmdlet; undefined = it has none, or more than one, and PowerShell refuses the call. One that every
 * cmdlet has gives way to its own: `-De` of Copy-Item is `Destination`, not `Debug` (tried in 5.1).
 */
function parameter(cmdlet, given) {
  const { order, values, switches } = CMDLETS[cmdlet];
  const own = [...order, ...`${values} ${switches}`.split(" ").filter(Boolean)];
  for (const names of [own, `${COMMON_VALUES} ${COMMON_SWITCHES}`.split(" ")]) {
    // PowerShell 7 calls the file of Out-File `Path` too.
    const known = [...names.map((name) => [name, name]), ...Object.entries({ path: "filepath", ...PARAMETER_ALIASES }).filter(([alias, name]) => names.includes(name) && !names.includes(alias))];
    const exact = known.find(([word]) => word === given);
    if (exact) return exact[1];
    const fits = new Set(known.filter(([word]) => word.startsWith(given)).map(([, name]) => name));
    if (fits.size) return fits.size === 1 ? [...fits][0] : undefined;
  }
}

const asParameter = (word = "") => /^-([a-z]+)(?::(.*))?$/is.exec(word) ?? [];

/** The words of a call by the parameter they go to. */
function bind(cmdlet, args) {
  const { order, values } = CMDLETS[cmdlet];
  const takesValue = new Set([...order, ...`${values} ${COMMON_VALUES}`.split(" ")]);
  const bound = {};
  const loose = [];
  for (let i = 0; i < args.length; i++) {
    const [, given, value] = asParameter(args[i]);
    const name = given && parameter(cmdlet, given.toLowerCase());
    if (!given) loose.push(args[i]);
    else if (takesValue.has(name)) bound[name] = value || args[++i];
    else if (name) bound[name] = value || "$true";
  }
  const open = order.filter((name) => !(name in bound) && !("literalpath" in bound && /^(?:file)?path$/.test(name)));
  open.forEach((name, i) => (bound[name] = loose[i]));
  return bound;
}

/** The switches of copy, move and xcopy, and of robocopy, by their own `/?`. Any other word with a slash is a path, as `/etc` in Bash. */
const COPY_SWITCH = /^\/{1,2}(?:-?[a-z]|d:[\d-]+|exclude:.*|compress|sparse|noclone)$/i;
const ROBOCOPY_SWITCH = new RegExp("^/{1,2}(?:[a-z]|256|zb|efsraw|sec|copyall|nocopy|secfix|timfix|purge|mir|move?|create|fat|pf|sj|sl|nodcopy|nooffload|compress|noclone|" +
  "xf|xd|xc|xn|xo|xx|xl|is|it|im|fft|dst|xjd?|xjf|reg|tbd|lfsm|ts|fp|bytes|ns|nc|nfl|ndl|np|eta|tee|njh|njs|unicode|quit|nosd|nodd|if|mt|(?:[a-z]+|a[+-]|log\\+|unilog\\+):.*)$", "i");
/** The words after the options of a program that runs another; `withValue` = its options whose value is the next word. */
function wrapped(args, withValue) {
  let i = 0;
  while (args[i]?.startsWith("-")) i += withValue.test(args[i]) ? 2 : 1;
  return args.slice(i);
}

/** What a shell is told to run; null = a script file, or nothing. */
function inlineCode(cmd, args) {
  if (cmd === "cmd") {
    const index = args.findIndex((arg) => /^\/{1,2}[ck]$/i.test(arg));
    return index < 0 ? null : args.slice(index + 1).join(" ");
  }
  if (!/^(?:powershell|pwsh)$/.test(cmd)) {
    const index = args.findIndex((arg) => /^-[a-z]*c$/.test(arg));
    return index < 0 ? null : args[index + 1] ?? null;
  }
  for (let i = 0; i < args.length; i++) {
    if (/^-(?:c|co[a-z]*)$/i.test(args[i])) return args.slice(i + 1).join(" ");
    if (/^-(?:f|file|e|ec|en[a-z]*)$/i.test(args[i])) return null;
    if (/^-(?:ep|ex[a-z]*|v[a-z]*|w[a-z]*|o[a-z]*|i|in[a-z]*|psc[a-z]*)$/i.test(args[i])) i++;
    else if (!args[i].startsWith("-")) return args.slice(i).join(" ");
  }
  return null;
}

/** Follows a change of folder in `at`: `cwd`, the one before it, and those put on a stack. */
function changeFolder(cmd, args, at) {
  const go = (folder) => ([at.last, at.cwd] = [at.cwd, folder]);
  const isPop = /^pop/.test(cmd);
  const isPush = /^push/.test(cmd);
  const words = args.filter((arg) => arg !== "--" && !(args.length > 1 && /^\/d$/i.test(arg)));
  const { path: named, literalpath, stackname = "" } = bind(isPop ? "pop-location" : isPush ? "push-location" : "set-location", words);
  const folder = literalpath ?? named;
  const stack = (at.stacks[stackname] ??= []);
  if (isPop) {
    if (stack.length) go(stack.pop());
  } else if (isPush && folder === undefined && at.isBash && stack.length) {
    // Without a folder Bash changes places with the last one. In PowerShell `pushd` is Push-Location, which stays.
    const last = stack.pop();
    stack.push(at.cwd);
    go(last);
  } else {
    if (isPush) stack.push(at.cwd);
    if (folder === "-") go(at.last);
    else if (folder !== undefined) go(absolute(folder, at.cwd));
    else if (cmd === "cd") go(homedir());
  }
}

/** What a cmdlet writes to. */
function* cmdletTargets(cmdlet, args, cwd) {
  const { whatif = "$false", literalpath, filepath, path: named, name, destination, destinationpath } = bind(cmdlet, args);
  // Asked what it would do, it does nothing.
  if (!/^\$false$/i.test(whatif)) return;
  const target = /^(?:copy|move)-item$/.test(cmdlet) ? destination ?? "."
    : cmdlet === "expand-archive" ? destinationpath ?? "."
    : literalpath ?? filepath ?? named ?? (name === undefined ? undefined : ".");
  for (const file of target?.split(",") ?? []) yield { target: file, cwd };
}

/**
 * The targets one command writes to, each with the folder it runs in. `at` follows `cd`; its `cwd` null = unknown. Before them comes
 * the command itself, as `cmd` with its `args`: this guard makes nothing of it, `live-data.mjs` does.
 */
function* destinations(words, at) {
  if (words[0] === "case") words = words.slice(3);
  // What stands before a command: `then`, `X=1`, `$x =`, an opening parenthesis.
  while (/^(?:if|elif|while|until|then|do|else|sudo|env|exec|nohup|time|command|!|\(|[^\s(]*\)|[a-z_]\w*=.*)$/i.test(words[0])) words = words.slice(1);
  if (words[1] === "=") words = words.slice(2);
  if (!words.length) return;
  // A list of PowerShell is one value: `a, b`.
  let [program, ...args] = words.join("\0").replaceAll(",\0", ",").split("\0");
  program = plain(program).replace(/^(?:\[void\])?\(+/i, "");
  if (/^[a-z]:$/i.test(program)) return void (at.cwd = `${program}\\`);
  const cmd = path.basename(program).toLowerCase().replace(/\.exe$/, "");
  yield { cmd, args: args.map((arg) => arg.replaceAll(DASH, "-")), cwd: at.cwd };
  if (/^(?:cd|chdir|sl|pushd|popd|(?:set|push|pop)-location)$/.test(cmd)) return changeFolder(cmd, args, at);
  const shared = SHARED_NAMES[cmd];
  const isPowerShell = shared && args.some((arg) => {
    const given = asParameter(arg)[1]?.toLowerCase();
    return given && (given.length > 2 || /^(?:ea|wa|wi)$/.test(given)) && parameter(shared, given);
  });
  const cmdlet = isPowerShell ? shared : CMDLET_ALIASES[cmd] ?? cmd;
  if (Object.hasOwn(CMDLETS, cmdlet) && (cmdlet !== "mkdir" || isPowerShell)) return yield* cmdletTargets(cmdlet, args, at.cwd);

  // A program of its own is given the text without its quotes.
  args = args.map((arg) => arg.replace(DASH, "-"));
  let { cwd } = at;
  /** A long name as given, or cut short as GNU takes it; `--output` and `--cookie` of curl are names of their own. */
  const isLong = (given, known) => known === given || (/^--[a-z-]{3}/.test(given) && !/^--(?:output|cookie)$/.test(given) && known.startsWith(given));
  /** All values of an option by its long names: `--name v`, `--name=v`. */
  const values = (...names) => args.flatMap((arg, i) => {
    const [, name, value] = /^(--[a-z-]+)=(.*)$/is.exec(arg) ?? [null, arg, args[i + 1]];
    return names.some((known) => isLong(name.toLowerCase(), known)) ? [value] : [];
  });
  /** All values of a one-letter option: `-o v`, `-ov`, `-sSov`. `flags` = the letters that take no value and may stand before it. */
  const letter = (name, flags) => args.flatMap((arg, i) => {
    const [, value] = new RegExp(`^-[${flags}]*${name}(.*)$`, "s").exec(arg) ?? [];
    return value === undefined ? [] : [value || args[i + 1]];
  });
  /** The words that are no option and no value of one. `letters` = the one-letter options that take a value, after any of `flags`. */
  const operands = (flags, letters, ...names) => args.filter((arg, i) => !arg.startsWith("-") &&
    !(letters && new RegExp(`^-[${flags}]*[${letters}]$`).test(args[i - 1])) && !names.some((known) => isLong(args[i - 1] ?? "", known)));
  /** `-OutFile v`, `-OutFile:v`, `-OutF v`: `curl` and `wget` are PowerShell's too. */
  const outFiles = () => args.flatMap((arg, i) => {
    const [, given, value] = asParameter(arg);
    return /^outf/i.test(given) && "outfile".startsWith(given.toLowerCase()) ? [value || args[i + 1]] : [];
  });
  const to = (target) => ({ target, cwd });
  /** The first that names any; PowerShell takes a list. */
  const first = (...lists) => (lists.find((list) => list.length) ?? []).flatMap((target) => target?.split(",") ?? []).map(to);
  switch (cmd) {
    case "powershell": case "pwsh": case "cmd": case "bash": case "sh": case "zsh": case "dash": {
      const code = inlineCode(cmd, args);
      if (code !== null) yield* shell(plain(code), cwd, !/^(?:powershell|pwsh|cmd)$/.test(cmd));
      break;
    }
    case "xargs":
      yield* destinations(wrapped(args, /^-[InPLdEsa]$/), at);
      break;
    case "timeout":
      yield* destinations(wrapped(args, /^-[sk]$/).slice(1), at);
      break;
    case "find":
      for (const [i, arg] of args.entries())
        if (/^-(?:exec|execdir|ok|okdir)$/.test(arg)) yield* destinations(args.slice(i + 1).filter((word) => !/^(?:\\?;?|\+)$/.test(word)), at);
      break;
    case "sed": {
      const flags = "bnErsuz";
      if (!args.some((arg) => new RegExp(`^(?:-[${flags}]*i|--in-)`).test(arg))) break;
      // The first word is the script, unless an option brought it.
      const isScriptNamed = [...values("--expression", "--file"), ...letter("[ef]", flags)].length > 0;
      yield* operands(flags, "efl", "--expression", "--file", "--line-length").slice(isScriptNamed ? 0 : 1).map(to);
      break;
    }
    case "touch":
      yield* operands("achm", "drt", "--date", "--reference", "--time").map(to);
      break;
    case "tee": case "mkdir": case "md":
      yield* first(operands("pvZ", "m", "--mode"));
      break;
    case "cp": case "mv": case "copy": case "move": case "xcopy": {
      let paths = operands("abdfHilLnPprRsuvxTZ", "S", "--suffix");
      if (/^(?:copy|move|xcopy)$/.test(cmd)) paths = paths.filter((arg) => !COPY_SWITCH.test(arg));
      // Asked to list, xcopy writes nothing.
      if (cmd === "xcopy" && args.some((arg) => /^\/{1,2}l$/i.test(arg))) break;
      yield* first(values("--target-directory"), letter("t", "abdfHilLnPprRsuvxZ"), [paths.slice(1).at(-1) ?? "."]);
      break;
    }
    case "robocopy":
      // Asked to list, it writes nothing but a log.
      if (!args.some((arg) => /^\/{1,2}l$/i.test(arg))) yield to(operands().filter((arg) => !ROBOCOPY_SWITCH.test(arg))[1]);
      yield* args.map((arg) => to(/^\/{1,2}(?:(?:uni)?log\+?|save):(.+)$/i.exec(arg)?.[1]));
      break;
    case "invoke-webrequest": case "invoke-restmethod": case "iwr": case "irm":
      yield* outFiles().map(to);
      break;
    case "curl": {
      const flags = "#0-9aBfgGiIjJklLMnNOpqRsSvVZ";
      const folders = values("--output-dir");
      yield* [...folders, ...outFiles(), ...values("--output", "--dump-header", "--cookie-jar"), ...["o", "D", "c"].flatMap((name) => letter(name, flags))].map(to);
      if (!folders.length && args.some((arg) => /^(?:-[#0-9aBfgGiIjJklLMnNpqRsSvVZ]*O|--remote-name)/.test(arg))) yield to(".");
      break;
    }
    case "wget":
      yield* [...outFiles(), ...values("--output-document", "--directory-prefix"), ...["O", "P"].flatMap((name) => letter(name, "bcdEFHkKLmNnpqrSvx46"))].map(to);
      break;
    case "git":
      for (; args[0]?.startsWith("-"); args = args.slice(/^(?:-[Cc]|--(?:git-dir|work-tree|namespace|config-env))$/.test(args[0]) ? 2 : 1))
        if (args[0] === "-C") cwd = absolute(args[1] ?? ".", cwd);
      if (args[0] === "clone" || (args[0] === "worktree" && args[1] === "add")) {
        const rest = args.slice(args[0] === "clone" ? 1 : 2);
        const paths = rest.filter((arg, i) => !arg.startsWith("-") && !GIT_VALUES.test(rest[i - 1]));
        yield* values("--separate-git-dir").map(to);
        yield to(args[0] === "clone" ? paths[1] ?? "." : paths[0]);
      }
      break;
    case "tar": {
      const flags = "a-eg-zABD-Z";
      // The first word may go without its dash: `tar xzf`.
      if (/^[a-z]+$/i.test(args[0])) args = [`-${args[0]}`, ...args.slice(1)];
      const does = (mode, ...names) => args.some((arg) => new RegExp(`^-[${flags}]*${mode}`).test(arg) || names.includes(arg));
      if (does("x", "--extract", "--get")) yield* first(values("--directory"), letter("C", flags), ["."]);
      else if (does("[cru]", "--create", "--append", "--update")) yield* first(values("--file"), letter("f", flags));
      break;
    }
  }
}

/** A command in parentheses, with what is nested in it. */
const nested = (depth) => `\\((?:"[^"]*"|'[^']*'|[^()"']${depth ? `|${nested(depth - 1)}` : ""})*\\)`;
const GROUP = nested(3);
const PARTS = new RegExp(`'[^']*'|"[^"]*"|${GROUP}`, "g");
const TOKENS = new RegExp([
  "<#[\\s\\S]*?#>|#[^\\n]*", // a comment, where a word would begin
  "[\\\\`]\\r?\\n", // a line that goes on
  "[\\d*]?>&[\\d-]", // one stream into another
  "[\\d*&]?>>?[|&]?|\\d?<{1,3}-?", // a redirection
  "[;&|\\n]",
  `(?:@'\\r?\\n[\\s\\S]*?\\n'@|@"\\r?\\n[\\s\\S]*?\\n"@|"[^"]*"|'[^']*'|${GROUP}|[^\\s"';&|<>])+`,
].join("|"), "g");

/** The end of the `$(…)` whose text begins at `i`, with quotes and parentheses nested in it; -1 = it has none. */
function closing(code, i, depth) {
  for (; depth < 40 && i < code.length; i++) {
    const char = code[i];
    if (char === ")") return i;
    if (char === "\\" || char === "`") i++;
    else if (char === "'") i = code.indexOf("'", i + 1);
    else if (char === '"') i = quoteEnd(code, i, depth + 1);
    else if (char === "(") i = closing(code, i + 1, depth + 1);
    if (i < 0) return -1;
  }
  return -1;
}

/** Where the double quote at `i` ends; -1 = nowhere. `put` is told each piece in it. In `"C:\dir\"` the `\` escapes nothing. */
function quoteEnd(code, i, depth, put = () => {}) {
  const drive = /"[A-Za-z]:\\[^"\n$]*"/y;
  drive.lastIndex = i;
  const [whole] = drive.exec(code) ?? [];
  if (whole) {
    put(whole.slice(1, -1));
    return i + whole.length - 1;
  }
  for (i++; i < code.length; i++) {
    const char = code[i];
    if (char === '"') return i;
    if (char === "$" && code[i + 1] === "(") {
      const end = closing(code, i + 2, depth);
      if (end < 0) return -1;
      put(null, code.slice(i + 2, end));
      i = end;
    } else if (char === "\\" || char === "`") {
      put(code[i + 1] === '"' ? HELD : code.slice(i, i + 2));
      i++;
    } else put(char);
  }
  return -1;
}

/**
 * Leaves double quotes with plain text in them, so that the next quote always ends it. Commands in it go to `aside`. From a quote that
 * nothing closes on, the code stays as it is. One pass, whatever the input: a slow hook would let the call through.
 */
function lift(code, aside) {
  const literal = /(?<![^\s;&|(])#[^\n]*|'[^']*'/y;
  let out = "";
  for (let i = 0; i < code.length; i++) {
    const hereText = code[i] === "@" && /^@'\r?\n/.test(code.slice(i, i + 4)) ? code.indexOf("\n'@", i) : -1;
    literal.lastIndex = i;
    const skipped = hereText > 0 ? code.slice(i, hereText + 3) : literal.exec(code)?.[0];
    if (skipped) {
      out += skipped;
      i += skipped.length - 1;
    } else if (code[i] === '"') {
      let text = "";
      const end = quoteEnd(code, i, 0, (piece, command) => (text += piece ?? `\u0004${aside.push(command) - 1}\u0005`));
      if (end < 0) return out + code.slice(i);
      out += `"${text}"`;
      i = end;
    } else out += code[i];
  }
  return out;
}

// Inspect recognizable commands, never execute or expand script code. `lifted` = what was put aside of a command that is a part of one read before.
function* shell(command, cwd, isBash, lifted) {
  const at = { cwd, isBash, last: null, stacks: {} };
  let words = [];
  let redirect = null;
  const aside = lifted ?? [];
  // The text a heredoc carries is no command.
  const code = command.replace(/(<<-?[ \t]*(['"]?)(\w+)\2[^\n]*)\n[\s\S]*?\n[ \t]*\3[ \t]*\r?(?=\n|$)/g, "$1");
  for (const [token] of ((lifted ? code : lift(code, aside)) + "\n").matchAll(TOKENS)) {
    if (/^(?:<?#|[\\`]\r?\n|[\d*]?>&[\d-])/.test(token)) continue;
    if (/^[;&|\n{}]$/.test(token)) {
      yield* destinations(words, at);
      words = [];
      redirect = null;
    } else if (/^(?:[\d*&]?>|\d?<)/.test(token)) {
      redirect = token.includes(">") ? "write" : "read";
    } else {
      // A block may begin without a space: `{mkdir x}`, `foreach(...){mkdir x}`. `{a,b}` and `@{u}` are none.
      const [, , first] = redirect ? [] : /^([%?]|\w*|[^{]*\))\{(?=[A-Za-z])([^{},]+)$/s.exec(token) ?? [];
      // Commands in it run too, in double quotes only those of `$()`.
      for (const [part] of token.matchAll(PARTS)) {
        if (part[0] === "(") yield* shell(part.slice(1, -1), at.cwd, isBash, aside);
        else if (part[0] === '"') for (const [, number] of part.matchAll(/\u0004(\d+)\u0005/g)) yield* shell(aside[number], at.cwd, isBash);
      }
      const value = token.replace(/(['"])(.*?)\1/gs, (_, quote, text) => text.replaceAll(",", COMMA)).replace(/^-/, /^['"]/.test(token) ? DASH : "-");
      if (redirect === "write") yield { target: value, cwd: at.cwd };
      else if (first) {
        yield* destinations(words, at);
        words = [first];
      } else if (!redirect) words.push(value);
      redirect = null;
    }
  }
}

const patched = (patch) => [...patch.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to):[ \t]*(.+)$/gm)].map(([, file]) => file.trim());

/**
 * What a call writes to and which commands it runs, as `destinations` gives them; before those of a command line comes the `line` itself.
 * `provider` as the hook is started with it; it tells the shell apart, as Codex calls its PowerShell `Bash`. `prepare` may change a line first.
 */
export function* written(call, provider, prepare = (line) => line) {
  const tool = call?.toolCall?.name ?? call?.tool_name;
  const args = call?.toolCall?.args ?? call?.tool_input ?? {};
  const cwd = args.workdir || args.cwd || args.Cwd || call?.cwd || process.cwd();
  const to = (target) => ({ target, cwd });
  switch (tool) {
    case "Write": case "Edit": case "NotebookEdit": case "write_file": case "edit_file":
    case "write_to_file": case "replace_file_content": case "multi_replace_file_content":
      // Each provider spells it its own way: file_path, notebook_path, TargetFile, Path (agy 1.6.6).
      yield* Object.entries(args).filter(([key]) => /^(?:(?:file|notebook)_?path|path|target_?file)$/i.test(key)).map(([, value]) => to(value));
      break;
    case "apply_patch": {
      const patch = typeof args === "string" ? args : args.patch ?? args.input ?? args.command;
      if (typeof patch === "string") yield* patched(patch).map(to);
      break;
    }
    case "Bash": case "PowerShell": case "shell": case "shell_command": case "local_shell":
    case "exec_command": case "run_command": case "Monitor": {
      const command = args.command ?? args.cmd ?? args.CommandLine ?? args.action?.command;
      // A list is run without a shell: each of its words stays whole, and none of them is syntax.
      const isBash = (tool === "Bash" || tool === "Monitor") && provider !== "codex";
      const isList = Array.isArray(command) && command.length > 1;
      const line = Array.isArray(command) ? command.join(" ") : command;
      if (typeof line === "string") {
        yield { line: prepare(line), cwd };
        yield* isList ? destinations(command.map((word) => prepare(String(word)).replaceAll(",", COMMA)), { cwd, isBash, last: null, stacks: {} }) : shell(prepare(line), cwd, isBash);
        // Codex also takes a patch as a command.
        if (/^\s*apply_patch\b/m.test(line)) yield* patched(line).map(to);
      }
      break;
    }
  }
}

export function bootWrite(call, provider) {
  for (const { target, cwd } of written(call, provider)) if (onBootDrive(target, cwd)) return true;
  return false;
}
