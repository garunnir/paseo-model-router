import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { parse as parseToml } from "smol-toml";
import { testFolder } from "../server/test-folder.ts";
import { PROVIDERS, syncHooks } from "./sync-hooks.mjs";

const FILES = { claude: ".claude/settings.json", codex: ".codex/config.toml", antigravity: ".gemini/config/hooks.json", opencode: ".config/opencode/plugins/model-router-guard.js" };

/** A home with the plugin installed in it and the files as given. */
function homeWith(files = {}) {
  const home = testFolder();
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
    writeFileSync(path.join(home, file), text);
  };
  put("plugin/seal/pre-tool-use.mjs", "");
  put("plugin/seal/opencode-guard.mjs", "export default { id: \"the guard\" };");
  put(".paseo/config.json", JSON.stringify({ plugins: { "model-router": { path: path.join(home, "plugin") } } }));
  for (const [name, text] of Object.entries(files)) put(FILES[name], text);
  return {
    home,
    script: path.join(home, "plugin/seal/pre-tool-use.mjs").replaceAll("\\", "/"),
    read: (name) => readFileSync(path.join(home, FILES[name]), "utf8"),
    put,
    sync: (check = false) => syncHooks({ home, paseoHome: path.join(home, ".paseo"), check }),
    states: async (check) => Object.fromEntries((await syncHooks({ home, paseoHome: path.join(home, ".paseo"), check })).map(({ name, state }) => [name, state])),
  };
}

const CLAUDE = JSON.stringify({
  model: "opus",
  hooks: {
    Stop: [{ matcher: "", hooks: [{ type: "command", command: "echo stop" }] }],
    PreToolUse: [
      { matcher: "Read", hooks: [{ type: "command", command: "mine" }] },
      { matcher: "Bash", hooks: [{ type: "command", command: "node", args: ["Z:/old/seal/pre-tool-use.mjs", "claude"] }, { type: "command", command: "mine too" }] },
    ],
  },
}, null, 4);
const CODEX = `# mine
model = "gpt-6.3-astra" # the best
big = 9007199254740993
when = 2026-12-30T01:02:03Z

[projects.'z:\\work']
trust_level = "trusted"

[[hooks.PreToolUse]]
matcher = "^mine$"

[[hooks.PreToolUse.hooks]]
type = "command"
command = "mine"

[[hooks.PreToolUse]]
matcher = '^Bash$'

[[hooks.PreToolUse.hooks]]
type = "command"
command = "node Z:/old/seal/pre-tool-use.mjs codex"

# about the screen
[tui]
quiet = true
`;
const ANTIGRAVITY = JSON.stringify({ mine: { PreToolUse: [{ matcher: "x", hooks: [{ type: "command", command: "mine" }] }], PostToolUse: [] } });

describe("the entries of the hook in the settings of the providers", () => {
  it("are written beside the user's own, once", async () => {
    const at = homeWith({ claude: CLAUDE, codex: CODEX, antigravity: ANTIGRAVITY });
    const ours = Object.fromEntries(Object.entries(PROVIDERS).map(([name, { groups }]) => [name, groups(at.script)]));
    const all = (state) => ({ claude: state, codex: state, antigravity: state, opencode: "not installed" });
    assert.deepEqual(await at.states(true), all("to write"));
    assert.deepEqual([at.read("claude"), at.read("codex"), at.read("antigravity")], [CLAUDE, CODEX, ANTIGRAVITY]);
    assert.deepEqual(await at.states(), all("written"));

    const before = JSON.parse(CLAUDE);
    assert.deepEqual(JSON.parse(at.read("claude")), { ...before, hooks: { ...before.hooks, PreToolUse: [
      before.hooks.PreToolUse[0], ...ours.claude, { matcher: "Bash", hooks: [{ type: "command", command: "mine too" }] },
    ] } });
    assert.match(at.read("claude"), /^ {4}"model"/m);
    assert.deepEqual(JSON.parse(at.read("antigravity")), { ...JSON.parse(ANTIGRAVITY), "orche-seal": { PreToolUse: ours.antigravity } });

    const text = at.read("codex");
    const [mine, ...rest] = JSON.parse(JSON.stringify(parseToml(text, { integersAsBigInt: "asNeeded" }).hooks.PreToolUse));
    assert.deepEqual([mine.matcher, rest], ["^mine$", ours.codex]);
    // All that is not ours is there to the letter.
    const [head, tail] = CODEX.split(/\[\[hooks\.PreToolUse\]\]\nmatcher = '\^Bash\$'[^]*?codex"\n/);
    assert.ok(text.startsWith(head) && text.endsWith(tail), text);

    const written = ["claude", "codex", "antigravity"].map(at.read);
    assert.deepEqual(await at.states(), all("up to date"));
    assert.deepEqual(["claude", "codex", "antigravity"].map(at.read), written);
    assert.deepEqual(readdirSync(path.join(at.home, ".codex")), ["config.toml"]);
  });
  it("go at the end of a file without any, with its line ends, and make a file that is not there", async () => {
    const at = homeWith({ codex: 'model = "x"\r\n', claude: "{}" });
    mkdirSync(path.join(at.home, ".gemini"));
    assert.deepEqual(await at.states(), { claude: "written", codex: "written", antigravity: "written", opencode: "not installed" });
    assert.match(at.read("codex"), /^model = "x"\r\n\r\n\[\[hooks\.PreToolUse\]\]\r\n/);
    assert.doesNotMatch(at.read("codex"), /[^\r]\n/);
    assert.deepEqual(await at.states(), { claude: "up to date", codex: "up to date", antigravity: "up to date", opencode: "not installed" });
  });
  it("a provider that is not installed is left out", async () => {
    const at = homeWith({ claude: "{}" });
    assert.deepEqual(await at.states(), { claude: "written", codex: "not installed", antigravity: "not installed", opencode: "not installed" });
    assert.ok(!existsSync(path.join(at.home, ".codex")));
  });
  it("OpenCode gets a file that passes the installed plugin on, and an old one is replaced", async () => {
    const at = homeWith();
    at.put(".config/opencode/plugins/mine.js", "mine");
    assert.equal((await at.states(true)).opencode, "to write");
    assert.ok(!existsSync(path.join(at.home, FILES.opencode)));
    assert.equal((await at.states()).opencode, "written");
    assert.equal((await import(pathToFileURL(path.join(at.home, FILES.opencode)))).default.id, "the guard");
    assert.equal((await at.states(true)).opencode, "up to date");
    at.put(FILES.opencode, 'export { default } from "file:///Z:/old/seal/opencode-guard.mjs";');
    assert.equal((await at.states()).opencode, "written");
    assert.deepEqual(readdirSync(path.join(at.home, ".config/opencode/plugins")), ["mine.js", "model-router-guard.js"]);
  });
  it("one file that cannot be read keeps all three from being written", async () => {
    for (const broken of [{ antigravity: "{ broken" }, { codex: "[tui\nquiet = true\n" }, { codex: "hooks = { PreToolUse = [] }\n" }]) {
      const at = homeWith({ claude: CLAUDE, codex: CODEX, ...broken });
      const [[name, text]] = Object.entries(broken);
      await assert.rejects(at.sync(), (error) => error.message.includes(path.basename(FILES[name])));
      assert.deepEqual([at.read("claude"), at.read(name)], [CLAUDE, text]);
    }
  });
  it("an entry of ours that breaks the file is replaced; a group shared with another hook is left alone", async () => {
    const broken = homeWith({ codex: CODEX.replace("'^Bash$'", "'^Bash$") });
    assert.throws(() => parseToml(broken.read("codex")));
    assert.equal((await broken.states()).codex, "written");
    assert.equal(parseToml(broken.read("codex"), { integersAsBigInt: true }).tui.quiet, true);
    const shared = CODEX.replace("# about the screen", '[[hooks.PreToolUse.hooks]]\ntype = "command"\ncommand = "mine too"\n');
    const at = homeWith({ codex: shared });
    await assert.rejects(at.sync(), /a \[\[hooks\.PreToolUse\]\] group of its own/);
    assert.equal(at.read("codex"), shared);
  });
  it("nothing is registered that is not installed", async () => {
    const at = homeWith({ claude: "{}" });
    at.put(".paseo/config.json", JSON.stringify({ plugins: { "model-router": { path: path.join(at.home, "gone") } } }));
    await assert.rejects(at.sync(), /is not there/);
  });
  it("the matchers name every tool of the list the hook reads", () => {
    const { tools, writes } = JSON.parse(readFileSync(new URL("../server/work/sealed-tools.json", import.meta.url), "utf8"));
    const matchers = Object.values(PROVIDERS).flatMap(({ groups }) => groups("x").map(({ matcher }) => new RegExp(`^(?:${matcher})$`)));
    assert.deepEqual([...tools, ...writes].filter((tool) => !matchers.some((matcher) => matcher.test(tool))), []);
  });
  it("the command says what is wrong by its exit code", async () => {
    const at = homeWith({ claude: "{}", codex: "" });
    const run = (...args) => promisify(execFile)(process.execPath, [fileURLToPath(new URL("sync-hooks.mjs", import.meta.url)), "--home", at.home, ...args]);
    await assert.rejects(run("--check"), (error) => error.code === 1 && /claude: to write/.test(error.stdout));
    assert.equal(at.read("claude"), "{}");
    assert.match((await run()).stdout, /codex: written[^]*trust the entries again/);
    assert.match((await run("--check")).stdout, /claude: up to date[^]*codex: up to date/);
  });
});
