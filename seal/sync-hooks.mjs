// Registers `pre-tool-use.mjs` in the user's own settings of Claude Code, Codex and Antigravity, and `opencode-guard.mjs` as a
// plugin of OpenCode: `node seal/sync-hooks.mjs [--check]`.
// It is the only thing to write those entries: by hand, one wrong quote keeps a provider from starting. Everything else in the
// files stays as it is. No file is written before the new text of all was made, and that of the three parsed again and says what it should.
// `--check` writes nothing; exit code 1 = an entry is missing or wrong, or a file cannot be read.

import { existsSync, readFileSync } from "node:fs";
import { rename } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { replaceFile } from "../server/replace-file.ts";

/** An entry of ours, wherever the plugin was installed when it was written. */
const isOurs = (hook) => /seal[\\/]+pre-tool-use\.mjs/.test(JSON.stringify(hook));

/** `folder` in the user's home is there when the provider is. The matchers name every tool of `server/work/sealed-tools.json`. */
export const PROVIDERS = {
  claude: {
    folder: ".claude", file: "settings.json",
    groups: (script) => [{
      matcher: "Bash|PowerShell|Monitor|mcp__.*|Write|Edit|NotebookEdit",
      // On the hook itself, not its group: without an answer of the script the tool is blocked.
      hooks: [{ type: "command", command: "node", args: [script, "claude"], timeout: 30, onFailure: "block" }],
    }],
    events: (config) => [(config.hooks ??= {})],
  },
  codex: {
    folder: ".codex", file: "config.toml",
    // Two groups, as Codex trusts each by its place and its hash: the first stays trusted when the file tools change.
    groups: (script) => ["^(Bash|shell|exec_command|shell_command|local_shell|write_stdin|mcp__.*)$", "^(apply_patch|write_file|edit_file)$"]
      .map((matcher) => ({ matcher, hooks: [{ type: "command", command: `node ${script} codex`, timeout: 10 }] })),
    events: (config) => [(config.hooks ??= {})],
  },
  antigravity: {
    folder: ".gemini", file: "config/hooks.json",
    groups: (script) => [{
      matcher: "run_command|run_workflow|call_mcp_tool|write_to_file|replace_file_content|multi_replace_file_content|write_file|edit_file",
      hooks: [{ type: "command", command: `node ${script} antigravity`, timeout: 10 }],
    }],
    // Every set of hooks has a name there; ours is the first of these.
    events: (config) => [(config["orche-seal"] ??= {}), ...Object.entries(config).filter(([name]) => name !== "orche-seal").map(([, set]) => set)],
  },
};

/** OpenCode loads each file of this folder. Ours is a file of its own that only passes the plugin on, so nothing in it is the user's. */
const OPENCODE = {
  folder: ".config/opencode", file: "plugins/model-router-guard.js",
  text: (script) => `// Written by seal/sync-hooks.mjs of the Paseo plugin model-router: do not edit.\nexport { default } from ${JSON.stringify(pathToFileURL(script).href)};\n`,
};

/** One text for settings that say the same, whatever the order of their keys and the classes of the parser. */
const meaning = (config) => JSON.stringify(config, (_, value) =>
  typeof value === "bigint" ? `${value}n` : value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value);

/** Changes the settings: our groups as they should be, at the place of the first there was, and all else untouched. */
function withOurs(config, { events }, groups) {
  events(config).forEach((set, at) => {
    const before = set?.PreToolUse ?? [];
    if (at > 0 && before.length === 0) return;
    const first = before.findIndex((group) => group.hooks?.some(isOurs));
    const others = before.flatMap((group) => {
      const hooks = group.hooks?.filter((hook) => !isOurs(hook));
      return hooks?.length === 0 && group.hooks.length > 0 ? [] : [hooks ? { ...group, hooks } : group];
    });
    if (at === 0) others.splice(first < 0 ? others.length : first, 0, ...groups);
    set.PreToolUse = others;
  });
  return config;
}

const GROUP = /^\s*\[\[\s*hooks\s*\.\s*PreToolUse\s*\]\]/;
const IN_GROUP = /^\s*\[\[?\s*hooks\s*\.\s*PreToolUse\s*\./;

/** The lines of a TOML file without the groups that are ours alone, and where the first of them began (null = none). */
function tomlWithoutOurs(text) {
  const lines = text.split(/\r?\n/);
  const kept = [];
  let first = null;
  for (let at = 0; at < lines.length; ) {
    let end = at + 1;
    if (GROUP.test(lines[at])) {
      while (end < lines.length && (!/^\s*\[/.test(lines[end]) || IN_GROUP.test(lines[end]))) end += 1;
      // What stands before the next header may be a comment on that one.
      while (/^\s*(#.*)?$/.test(lines[end - 1])) end -= 1;
      const [, ...hooks] = lines.slice(at, end).join("\n").split(/^\s*\[\[?\s*hooks\s*\.\s*PreToolUse\s*\..*$/m);
      if (hooks.length > 0 && hooks.every(isOurs)) {
        first ??= kept.length;
        at = end;
        continue;
      }
    }
    kept.push(...lines.slice(at, end));
    at = end;
  }
  return { lines: kept, first };
}

/** Codex's file is not written anew as a whole: that would lose its comments and its order. */
function nextToml(text, provider, groups) {
  const { lines, first } = tomlWithoutOurs(text);
  let config;
  try {
    config = parseToml(text, { integersAsBigInt: "asNeeded" });
  } catch (error) {
    // When all that is broken is an entry of ours, a new one repairs the file.
    if (first === null) throw error;
    config = parseToml(lines.join("\n"), { integersAsBigInt: "asNeeded" });
  }
  const ours = stringifyToml({ hooks: { PreToolUse: groups } }).trimEnd().split("\n").filter((line) => !/^\s*\[hooks\]\s*$/.test(line));
  const at = first ?? lines.length;
  if (at > 0 && lines[at - 1]?.trim()) ours.unshift("");
  if (lines[at]?.trim() || at === lines.length) ours.push("");
  lines.splice(at, 0, ...ours);
  return { wanted: withOurs(config, provider, groups), text: lines.join(text.includes("\r\n") ? "\r\n" : "\n") };
}

function nextJson(text, provider, groups) {
  const wanted = withOurs(JSON.parse(text), provider, groups);
  const indent = /^[ \t]+(?=")/m.exec(text)?.[0] ?? 2;
  const next = JSON.stringify(wanted, null, indent) + (/\n$/.test(text) ? "\n" : "");
  return { wanted, text: text.includes("\r\n") ? next.replaceAll("\n", "\r\n") : next };
}

/** What is to be done with one provider's file. Throws when it cannot be read or would not say what it should. */
function plan(name, home, script) {
  const provider = PROVIDERS[name];
  if (!existsSync(path.join(home, provider.folder))) return { name, state: "not installed" };
  const file = path.join(home, provider.folder, provider.file);
  const isToml = file.endsWith(".toml");
  const parse = (text) => (isToml ? parseToml(text, { integersAsBigInt: "asNeeded" }) : JSON.parse(text));
  try {
    const saved = existsSync(file) ? readFileSync(file, "utf8") : null;
    const bom = saved?.startsWith("\uFEFF") ? "\uFEFF" : "";
    const before = saved?.slice(bom.length) ?? (isToml ? "" : "{}\n");
    const { wanted, text } = (isToml ? nextToml : nextJson)(before, provider, provider.groups(script));
    const says = (candidate) => meaning(parse(candidate)) === meaning(wanted);
    let isRight = false;
    try {
      isRight = saved !== null && says(before);
    } catch {
      // Broken in our entry alone: `text` repairs it.
    }
    if (isRight) return { name, file, state: "up to date" };
    if (!says(text)) throw new Error("our entry cannot be told apart from the rest of the hooks; put it in a [[hooks.PreToolUse]] group of its own");
    return { name, file, state: "to write", saved, text: bom + text, says: (candidate) => says(candidate.slice(bom.length)) };
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : error}`, { cause: error });
  }
}

function planOpenCode(home, script) {
  const name = "opencode";
  if (!existsSync(path.join(home, OPENCODE.folder))) return { name, state: "not installed" };
  const file = path.join(home, OPENCODE.folder, OPENCODE.file);
  const text = OPENCODE.text(script);
  const saved = existsSync(file) ? readFileSync(file, "utf8") : null;
  return { name, file, state: saved === text ? "up to date" : "to write", saved, text, says: (candidate) => candidate === text };
}

/** A script of the plugin as it is installed: this file may be run from a worktree, which is gone some day. */
function installedScript(paseoHome, name) {
  const dir = JSON.parse(readFileSync(path.join(paseoHome, "config.json"), "utf8")).plugins?.["model-router"]?.path;
  if (typeof dir !== "string") throw new Error("Paseo's config.json names no folder for the plugin model-router");
  const script = path.join(dir, "seal", name).replaceAll("\\", "/");
  if (!existsSync(script)) throw new Error(`${script} is not there; nothing is registered`);
  if (/\s/.test(script)) throw new Error(`${script}: a path with a space does not work in the settings of Codex and Antigravity`);
  return script;
}

/** Answers what became of each file. Throws before any is written when one cannot be. */
export async function syncHooks({ home, paseoHome, check = false }) {
  const script = installedScript(paseoHome, "pre-tool-use.mjs");
  const guard = installedScript(paseoHome, "opencode-guard.mjs");
  const plans = [...Object.keys(PROVIDERS).map((name) => plan(name, home, script)), planOpenCode(home, guard)];
  if (check) return plans.map(({ name, file, state }) => ({ name, file, state }));
  for (const todo of plans.filter(({ state }) => state === "to write")) {
    const { file, saved, says, text } = todo;
    await replaceFile(file, text, async (written, to) => {
      if (!says(readFileSync(written, "utf8"))) throw new Error(`${file}: not written as it should be; the old file stays`);
      // The provider writes this file too.
      if ((existsSync(to) ? readFileSync(to, "utf8") : null) !== saved) throw new Error(`${file}: changed meanwhile; run this again`);
      await rename(written, to);
    });
    todo.state = "written";
  }
  return plans.map(({ name, file, state }) => ({ name, file, state }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { check: { type: "boolean" }, home: { type: "string" }, "paseo-home": { type: "string" } } });
  const home = values.home ?? homedir();
  const paseoHome = values["paseo-home"] ?? (values.home ? path.join(home, ".paseo") : process.env.PASEO_HOME?.trim() || path.join(home, ".paseo"));
  try {
    const done = await syncHooks({ home, paseoHome, check: values.check });
    for (const { name, file, state } of done) console.log(`${name}: ${state}${file ? ` (${file})` : ""}`);
    if (done.some(({ name, state }) => name === "codex" && state === "written")) console.log("Codex skips a hook it does not trust, without a word: open /hooks in Codex and trust the entries again.");
    if (done.some(({ state }) => state === "to write")) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
