import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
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

function onBootDrive(target, cwd) {
  if (typeof target !== "string" || !target || /^(?:nul|\/dev\/null|\$null)$/i.test(target)) return false;
  const expanded = target.replace(/^(?:%(TEMP|TMP|USERPROFILE)%|\$env:(TEMP|TMP|USERPROFILE)|(~))(?=[\\/]|$)/i,
    (token, a, b) => process.env[(a || b || "USERPROFILE").toUpperCase()] || token)
    .replace(/^\/(?:mnt\/)?([a-z])\//i, "$1:/").replace(/^\\\\\?\\/, "");
  if (/^[$%]/.test(expanded)) return false;
  const file = physical(path.resolve(cwd, expanded));
  if (!/^c:[\\/]/i.test(file)) return false;
  return ![process.env.TEMP, process.env.TMP, tmpdir()].filter(Boolean).some((temp) => {
    const rel = path.relative(physical(path.resolve(temp)), file);
    return !path.isAbsolute(rel) && !/^\.\.(?:\\|$)/.test(rel);
  });
}

function* destinations(words) {
  if (!words.length) return;
  const [program, ...args] = words;
  const cmd = path.basename(program).toLowerCase().replace(/\.exe$/, "");
  const option = (...names) => {
    const index = args.findIndex((arg) => names.includes(arg.toLowerCase()));
    if (index >= 0) return args[index + 1];
  };
  const positional = args.filter((arg, i) => !arg.startsWith("-") &&
    !/^-(itemtype|type|encoding|width|value|name)$/i.test(args[i - 1]));
  switch (cmd) {
    case "powershell": case "pwsh": case "cmd": case "bash": case "sh": {
      const index = args.findIndex((arg) => /^(?:-command|-c|-lc|\/c)$/i.test(arg));
      if (index >= 0) yield* shell(args.slice(index + 1).join(" "));
      break;
    }
    case "out-file": case "tee-object": case "tee":
      yield option("-filepath", "-literalpath", "-path") ?? positional[0];
      break;
    case "set-content": case "add-content": case "new-item": case "sc": case "ac": case "ni":
      yield option("-path", "-literalpath") ?? positional[0];
      break;
    case "mkdir": case "md": case "touch":
      yield* positional;
      break;
    case "copy-item": case "move-item": case "cp": case "mv": case "copy": case "move": case "xcopy":
    case "cpi": case "mi": {
      const paths = positional.filter((arg) => !/^\/[a-z-]+$/i.test(arg));
      yield option("-destination", "-targetdirectory", "-t") ?? (paths.length > 1 ? paths.at(-1) : ".");
      break;
    }
    case "robocopy":
      yield positional[1];
      break;
    case "invoke-webrequest": case "invoke-restmethod": case "iwr": case "irm": case "curl": case "wget": {
      const index = args.indexOf(cmd === "wget" ? "-O" : "-o");
      yield option("-outfile", "--output", "--output-document") ?? (index >= 0 ? args[index + 1] : undefined);
      break;
    }
    case "git":
      if (args[0] === "clone" || (args[0] === "worktree" && args[1] === "add")) {
        const rest = args.slice(args[0] === "clone" ? 1 : 2);
        const paths = [];
        for (let i = 0; i < rest.length; i++) {
          if (/^(-[bB]|--branch|--depth|--origin|--reference)$/.test(rest[i])) i++;
          else if (!rest[i].startsWith("-")) paths.push(rest[i]);
        }
        yield args[0] === "clone" ? paths[1] ?? "." : paths[0];
      }
      break;
    case "expand-archive":
      yield option("-destinationpath") ?? positional[1] ?? ".";
      break;
    case "tar":
      if (args.some((arg) => /^-?[a-z]*x[a-z]*$/i.test(arg) || arg === "--extract"))
        yield option("-c", "--directory") ?? ".";
      break;
  }
}

// Inspect recognizable commands, never execute or expand script code.
function* shell(command) {
  let words = [];
  let redirect = false;
  for (const [token] of (command + "\n").matchAll(/"[^"]*"|'[^']*'|>>?|[;&|\n]|[^\s"';&|>]+/g)) {
    if (/^[;&|\n]$/.test(token)) {
      yield* destinations(words);
      words = [];
      redirect = false;
    } else if (token.startsWith(">")) {
      redirect = true;
    } else {
      const value = token.replace(/^(['"])(.*)\1$/s, "$2");
      if (redirect) yield value;
      else words.push(value);
      redirect = false;
    }
  }
}

export function bootWrite(call) {
  const tool = call?.toolCall?.name ?? call?.tool_name;
  const args = call?.toolCall?.args ?? call?.tool_input ?? {};
  const cwd = args.workdir || args.cwd || args.Cwd || call?.cwd || process.cwd();
  const blocked = (file) => onBootDrive(file, cwd);
  switch (tool) {
    case "Write": case "Edit": case "NotebookEdit": case "write_file": case "edit_file":
    case "write_to_file": case "replace_file_content": case "multi_replace_file_content":
      return blocked(args.file_path ?? args.notebook_path ?? args.TargetFile ?? args.path ?? args.filePath ?? args.target_file);
    case "apply_patch": {
      const patch = typeof args === "string" ? args : args.patch ?? args.input ?? args.command;
      if (typeof patch === "string") {
        for (const [, file] of patch.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to):[ \t]*(.+)$/gm))
          if (blocked(file.trim())) return true;
      }
      break;
    }
    case "Bash": case "PowerShell": case "shell": case "shell_command": case "local_shell":
    case "exec_command": case "run_command": case "Monitor": {
      const command = args.command ?? args.cmd ?? args.CommandLine ?? args.action?.command;
      const line = Array.isArray(command) ? (/^(-c|-lc|-command|\/c)$/i.test(command.at(-2)) ? command.at(-1) : command.join(" ")) : command;
      if (typeof line === "string") {
        for (const file of shell(line)) if (blocked(file)) return true;
      }
      break;
    }
  }
  return false;
}
