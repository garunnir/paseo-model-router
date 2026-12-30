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

/** The path as Node reads it; null = it hangs on a variable only the shell knows. A bare `$name` counts only when shells set it. */
function absolute(target, cwd) {
  const expanded = target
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

/** The targets one command writes to, each with the folder it runs in. `at.cwd` follows `cd`; null = unknown. */
function* destinations(words, at) {
  // What stands before a command: `then`, `X=1`, `$x =`, an opening parenthesis.
  while (/^(?:then|do|else|sudo|time|command|!|\(|[a-z_]\w*=.*)$/i.test(words[0])) words = words.slice(1);
  if (words[1] === "=") words = words.slice(2);
  if (!words.length) return;
  // A list of PowerShell is one value: `a, b`.
  let [program, ...args] = words.join("\0").replaceAll(",\0", ",").split("\0");
  let { cwd } = at;
  const cmd = path.basename(program.replace(/^(?:\[void\])?\(+/i, "")).toLowerCase().replace(/\.exe$/, "");
  // Asked what it would do, a cmdlet, robocopy and xcopy write nothing but a log.
  const isTrial = args.some((arg) => /^-whatif$/i.test(arg) || (/^(?:robo|x)copy$/.test(cmd) && /^\/{1,2}l$/i.test(arg)));
  if (isTrial && cmd !== "robocopy") return;
  /** All values of an option by its long names: `--name v`, `--name=v`, and of a cmdlet `-Name v`, `-Name:v`, `-Na v`. */
  const values = (...names) => args.flatMap((arg, i) => {
    const [, name, value] = /^(--[a-z-]+)=(.*)$/is.exec(arg) ?? /^(-[a-z]+):(.*)$/is.exec(arg) ?? [null, arg, args[i + 1]];
    const given = name.toLowerCase();
    return names.some((known) => known === given || (/^-[a-z]{2}/.test(given) && known.startsWith(given))) ? [value] : [];
  });
  /** All values of a one-letter option: `-o v`, `-ov`, `-sSov`. `flags` = the letters that take no value and may stand before it. */
  const letter = (name, flags) => args.flatMap((arg, i) => {
    const [, value] = new RegExp(`^-[${flags}]*${name}(.*)$`, "s").exec(arg) ?? [];
    return value === undefined ? [] : [value || args[i + 1]];
  });
  const positional = args.filter((arg, i) => !arg.startsWith("-") &&
    !/^-(itemtype|type|encoding|width|value|name|erroraction|ea|filter|include|exclude)$/i.test(args[i - 1]));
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
      if (index >= 0) yield* shell(args.slice(index + 1).join(" "), cwd);
      break;
    }
    case "out-file": case "tee-object": case "set-content": case "add-content": case "new-item": case "sc": case "ac": case "ni":
      yield* first(values("-filepath", "-literalpath", "-path"), positional.slice(0, 1));
      break;
    case "tee": case "mkdir": case "md": case "touch":
      yield* first(values("-filepath", "-literalpath", "-path"), positional);
      break;
    case "copy-item": case "move-item": case "cp": case "mv": case "copy": case "move": case "xcopy":
    case "cpi": case "mi": {
      const paths = positional.filter((arg) => !/^\/{1,2}[a-z-]+$/i.test(arg));
      yield* first(values("-destination", "--target-directory"), letter("t", "abdfHilLnPprRsuvxZ"), [paths.length > 1 ? paths.at(-1) : "."]);
      break;
    }
    case "robocopy":
      if (!isTrial) yield to(positional.filter((arg) => !/^\/{1,2}[a-z]+\d*(?:[:+].*)?$/i.test(arg))[1]);
      yield* args.map((arg) => to(/^\/{1,2}(?:uni)?log\+?:(.+)$/i.exec(arg)?.[1]));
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
      yield* first(values("-destinationpath"), [positional[1] ?? "."]);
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

// Inspect recognizable commands, never execute or expand script code.
function* shell(command, cwd) {
  const at = { cwd };
  let words = [];
  let redirect = false;
  // The text a heredoc carries is no command. A line that goes on is one line.
  const code = command.replace(/(<<-?[ \t]*(['"]?)(\w+)\2[^\n]*)\n[\s\S]*?\n[ \t]*\3[ \t]*\r?(?=\n|$)/g, "$1").replace(/[\\`]\r?\n/g, " ");
  for (const [token] of (code + "\n").matchAll(/\d?>>?|[;&|\n]|(?:"[^"]*"|'[^']*'|[^\s"';&|>])+/g)) {
    if (/^[;&|\n{}]$/.test(token)) {
      yield* destinations(words, at);
      words = [];
      redirect = false;
    } else if (/^\d?>/.test(token)) {
      redirect = true;
    } else {
      const value = token.replace(/(['"])(.*?)\1/gs, "$2");
      if (redirect) yield { target: value, cwd: at.cwd };
      else words.push(value);
      redirect = false;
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
