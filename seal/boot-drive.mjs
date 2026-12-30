import { realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path/win32";

// A file and even its parents may not exist yet. Resolve both directions of a junction.
function physical(file) {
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

/** What stood in quotes, so that it is not taken for syntax: `"`, a `-` that begins a word, and a comma. `plain` gives the text back. */
const HELD = "\u0001", DASH = "\u0002", COMMA = "\u0003";
const plain = (text) => text.replaceAll(HELD, '"').replaceAll(DASH, "-").replaceAll(COMMA, ",");

/** The path as Node reads it; null = it hangs on a variable only the shell knows. A bare `$name` counts only when shells set it. */
function absolute(target, cwd) {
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

/** The parameters of the cmdlets below that take a value (`Get-Command`, without the switches), and their short names. */
const CMDLET_VALUES = ["credential", "destination", "destinationpath", "encoding", "erroraction", "errorvariable", "exclude", "filepath", "filter", "fromsession",
  "include", "informationaction", "informationvariable", "inputobject", "itemtype", "literalpath", "name", "outbuffer", "outvariable", "path", "pipelinevariable",
  "pspath", "stackname", "stream", "target", "tosession", "type", "value", "variable", "warningaction", "warningvariable", "width"];
const takesValue = (arg = "") => /^-(?:ea|ev|infa|iv|ob|ov|wa|wv)$/i.test(arg) ||
  (/^-[a-z]{3}/i.test(arg) && CMDLET_VALUES.some((name) => name.startsWith(arg.slice(1).toLowerCase())));

/** The switches of copy, move and xcopy, and of robocopy, by their own `/?`. Any other word with a slash is a path, as `/etc` in Bash. */
const COPY_SWITCH = /^\/{1,2}(?:-?[a-z]|d:[\d-]+|exclude:.*|compress|sparse|noclone)$/i;
const ROBOCOPY_SWITCH = new RegExp("^/{1,2}(?:[a-z]|256|zb|efsraw|sec|copyall|nocopy|secfix|timfix|purge|mir|move?|create|fat|pf|sj|sl|nodcopy|nooffload|compress|noclone|" +
  "xf|xd|xc|xn|xo|xx|xl|is|it|im|fft|dst|xjd?|xjf|reg|tbd|lfsm|ts|fp|bytes|ns|nc|nfl|ndl|np|eta|tee|njh|njs|unicode|quit|nosd|nodd|if|mt|(?:[a-z]+|a[+-]|log\\+|unilog\\+):.*)$", "i");
/** What takes `-WhatIf`, by name and alias. */
const HAS_WHATIF = /^(?:(?:out|copy|move)-(?:file|item)|(?:set|add)-content|new-item|expand-archive|sc|ac|ni|cpi?|copy|mi|mv|move|mkdir|md)$/;

/** The targets one command writes to, each with the folder it runs in. `at.cwd` follows `cd`; null = unknown. */
function* destinations(words, at) {
  if (words[0] === "case") words = words.slice(3);
  // What stands before a command: `then`, `X=1`, `$x =`, an opening parenthesis.
  while (/^(?:if|elif|while|until|then|do|else|sudo|env|exec|nohup|time|command|!|\(|[^\s(]*\)|[a-z_]\w*=.*)$/i.test(words[0])) words = words.slice(1);
  if (words[1] === "=") words = words.slice(2);
  if (!words.length) return;
  // A list of PowerShell is one value: `a, b`.
  let [program, ...args] = words.join("\0").replaceAll(",\0", ",").split("\0");
  let { cwd } = at;
  const cmd = path.basename(program.replace(/^(?:\[void\])?\(+/i, "")).toLowerCase().replace(/\.exe$/, "");
  // Asked what it would do, a cmdlet, robocopy and xcopy write nothing but a log.
  const isTrial = args.some((arg) => (HAS_WHATIF.test(cmd) && /^-(?:whatif|wi)(?::\$true)?$/i.test(arg)) || (/^(?:robo|x)copy$/.test(cmd) && /^\/{1,2}l$/i.test(arg)));
  if (isTrial && cmd !== "robocopy") return;
  /** A long name as given, or cut short as GNU takes it; `--output` and `--cookie` of curl are names of their own. */
  const isLong = (given, known) => known === given || (/^--[a-z-]{3}/.test(given) && !/^--(?:output|cookie)$/.test(given) && known.startsWith(given));
  /** All values of an option by its long names: `--name v`, `--name=v`, and of a cmdlet `-Name v`, `-Name:v`, `-Nam v`. */
  const values = (...names) => args.flatMap((arg, i) => {
    const [, name, value] = /^(--[a-z-]+)=(.*)$/is.exec(arg) ?? /^(-[a-z]+):(.*)$/is.exec(arg) ?? [null, arg, args[i + 1]];
    const given = name.toLowerCase();
    return names.some((known) => isLong(given, known) || (/^-[a-z]{3}/.test(given) && known.startsWith(given))) ? [value] : [];
  });
  /** All values of a one-letter option: `-o v`, `-ov`, `-sSov`. `flags` = the letters that take no value and may stand before it. */
  const letter = (name, flags) => args.flatMap((arg, i) => {
    const [, value] = new RegExp(`^-[${flags}]*${name}(.*)$`, "s").exec(arg) ?? [];
    return value === undefined ? [] : [value || args[i + 1]];
  });
  /** The words that are no option and no value of one. `letters` = the one-letter options that take a value, after any of `flags`. */
  const operands = (flags, letters, ...names) => args.filter((arg, i) => !arg.startsWith("-") && !takesValue(args[i - 1]) &&
    !(letters && new RegExp(`^-[${flags}]*[${letters}]$`).test(args[i - 1])) && !names.some((known) => isLong(args[i - 1] ?? "", known)));
  const positional = operands();
  /** A cmdlet that is told its source by name takes the target as its first word. */
  const isSourceNamed = values("-path", "-literalpath", "-pspath").length > 0;
  const to = (target) => ({ target, cwd });
  /** The first that names any; a cmdlet takes a list. */
  const first = (...lists) => (lists.find((list) => list.length) ?? []).flatMap((target) => target?.split(",") ?? []).map(to);
  switch (cmd) {
    case "cd": case "chdir": case "pushd": case "set-location": case "push-location": case "sl": {
      const folder = values("-path", "-literalpath")[0] ?? positional.find((arg) => !/^\/d$/i.test(arg));
      // Without a folder, or with `-`, where it goes depends on the shell.
      at.cwd = folder === undefined ? null : absolute(folder, cwd);
      break;
    }
    case "powershell": case "pwsh": case "cmd": case "bash": case "sh": {
      const index = args.findIndex((arg) => /^(?:-command|-c|-lc|\/{1,2}c)$/i.test(arg));
      if (index >= 0) yield* shell(plain(args.slice(index + 1).join(" ")), cwd);
      break;
    }
    case "out-file": case "tee-object": case "set-content": case "add-content": case "new-item": case "sc": case "ac": case "ni":
      yield* first(values("-filepath", "-literalpath", "-path"), positional.slice(0, 1), values("-name").map(() => "."));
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
      yield* first(values("-filepath", "-literalpath", "-path"), operands("pvZ", "m", "--mode"));
      break;
    case "copy-item": case "move-item": case "cp": case "mv": case "copy": case "move": case "xcopy":
    case "cpi": case "mi": {
      let paths = operands("abdfHilLnPprRsuvxTZ", "S", "--suffix");
      if (/^(?:copy|move|xcopy)$/.test(cmd)) paths = paths.filter((arg) => !COPY_SWITCH.test(arg));
      yield* first(values("-destination", "--target-directory"), args.some(takesValue) ? [] : letter("t", "abdfHilLnPprRsuvxZ"), [(isSourceNamed ? paths[0] : paths.slice(1).at(-1)) ?? "."]);
      break;
    }
    case "robocopy":
      if (!isTrial) yield to(positional.filter((arg) => !ROBOCOPY_SWITCH.test(arg))[1]);
      yield* args.map((arg) => to(/^\/{1,2}(?:(?:uni)?log\+?|save):(.+)$/i.exec(arg)?.[1]));
      break;
    case "invoke-webrequest": case "invoke-restmethod": case "iwr": case "irm":
      yield* values("-outfile").map(to);
      break;
    case "curl": {
      const flags = "#0-9aBfgGiIjJklLMnNOpqRsSvVZ";
      const folders = values("--output-dir");
      yield* [...folders, ...values("-outfile", "--output", "--dump-header", "--cookie-jar"), ...["o", "D", "c"].flatMap((name) => letter(name, flags))].map(to);
      if (!folders.length && args.some((arg) => /^(?:-[#0-9aBfgGiIjJklLMnNpqRsSvVZ]*O|--remote-name)/.test(arg))) yield to(".");
      break;
    }
    case "wget":
      yield* [...values("-outfile", "--output-document", "--directory-prefix"), ...["O", "P"].flatMap((name) => letter(name, "bcdEFHkKLmNnpqrSvx46"))].map(to);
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
    case "expand-archive":
      yield* first(values("-destinationpath"), [positional[isSourceNamed ? 0 : 1] ?? "."]);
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
const TOKENS = new RegExp([
  "<#[\\s\\S]*?#>|#[^\\n]*", // a comment, where a word would begin
  "[\\\\`]\\r?\\n", // a line that goes on
  "[\\d*]?>&[\\d-]", // one stream into another
  "[\\d*&]?>>?[|&]?|\\d?<{1,3}-?", // a redirection
  "[;&|\\n]",
  `(?:@'\\r?\\n[\\s\\S]*?\\n'@|@"\\r?\\n[\\s\\S]*?\\n"@|"[^"]*"|'[^']*'|${GROUP}|[^\\s"';&|<>])+`,
].join("|"), "g");

/**
 * Puts HELD for each \" and `" inside double quotes, so that a quote always ends its text below. In "C:\dir\" it does end it, and
 * where nothing closes the text it stays as it is. One pass, whatever the input: a slow hook would let the call through.
 */
const holdQuotes = (code) => code.replace(
  /(?<![^\s;&|])#[^\n]*|@'\r?\n[\s\S]*?\n'@|'[^']*'|"[A-Za-z]:\\[^"\n]*"|"(?:[^"\\`]|[\\`][\s\S]?)*(?:"|$)/g,
  (text) => (/^"(?![A-Za-z]:\\[^"\n]*"$)[\s\S]*"$/.test(text) ? text.replace(/[\\`]"(?!$)/g, HELD) : text));

// Inspect recognizable commands, never execute or expand script code.
function* shell(command, cwd) {
  const at = { cwd };
  let words = [];
  let redirect = null;
  // The text a heredoc carries is no command.
  const code = command.replace(/(<<-?[ \t]*(['"]?)(\w+)\2[^\n]*)\n[\s\S]*?\n[ \t]*\3[ \t]*\r?(?=\n|$)/g, "$1");
  for (const [token] of (holdQuotes(code) + "\n").matchAll(TOKENS)) {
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
      const inner = token.replace(/'[^']*'/g, "''").replace(new RegExp(`"[^"]*"`, "g"), (text) => (text.match(new RegExp(`\\$${GROUP}`, "g")) ?? []).join(" "));
      for (const [group] of inner.matchAll(new RegExp(GROUP, "g"))) yield* shell(plain(group.slice(1, -1)), at.cwd);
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

export function bootWrite(call) {
  const tool = call?.toolCall?.name ?? call?.tool_name;
  const args = call?.toolCall?.args ?? call?.tool_input ?? {};
  const cwd = args.workdir || args.cwd || args.Cwd || call?.cwd || process.cwd();
  const blocked = (file) => onBootDrive(file, cwd);
  switch (tool) {
    case "Write": case "Edit": case "NotebookEdit": case "write_file": case "edit_file":
    case "write_to_file": case "replace_file_content": case "multi_replace_file_content":
      // Each provider spells it its own way: file_path, notebook_path, TargetFile, Path (agy 1.6.6).
      return Object.entries(args).some(([key, value]) => /^(?:(?:file|notebook)_?path|path|target_?file)$/i.test(key) && blocked(value));
    case "apply_patch": {
      const patch = typeof args === "string" ? args : args.patch ?? args.input ?? args.command;
      return typeof patch === "string" && patched(patch).some(blocked);
    }
    case "Bash": case "PowerShell": case "shell": case "shell_command": case "local_shell":
    case "exec_command": case "run_command": case "Monitor": {
      const command = args.command ?? args.cmd ?? args.CommandLine ?? args.action?.command;
      const line = Array.isArray(command) ? (/^(-c|-lc|-command|\/c)$/i.test(command.at(-2)) ? command.at(-1) : command.join(" ")) : command;
      if (typeof line === "string") {
        for (const { target, cwd: folder } of shell(line, cwd)) if (onBootDrive(target, folder)) return true;
        // Codex also takes a patch as a command.
        if (/^\s*apply_patch\b/m.test(line)) return patched(line).some(blocked);
      }
      break;
    }
  }
  return false;
}
