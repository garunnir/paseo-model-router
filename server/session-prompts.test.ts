import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CATEGORIES } from "../shared/policy.ts";
import { pluginDir } from "./paseo/plugin-dir.ts";
import { categoryPart, promptParts } from "./session-prompts.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

describe("the text a session is given", () => {
  it("all but development are pointed to its rules, by a path that is good from any folder", () => {
    for (const category of CATEGORIES) {
      const { text: line } = categoryPart(category, ROOT);
      assert.match(line, new RegExp(`^Session category: ${category}\\.`));
      const file = /read (.+dev\.md) first/.exec(line)?.[1];
      if (category === "dev") assert.equal(file, undefined);
      else assert.ok(file && path.isAbsolute(file) && existsSync(file), line);
    }
  });
  it("every paragraph of the standing rules is in its file, and in no other", () => {
    const HEADS = {
      "interactive.md": ["Scheduling", "Knowledge-gap issues", "Post-plan wrap-up", "Fresh-session handover", "Viewer:", "Before showing the user a proposal", "**What investigation can settle", "When the user corrects you or you find your own error"],
      "delegation.md": ["Customizations:", "Orchestrator-level rules", "Role separation", "Premise-Breaker on refactoring/optimization loops"],
      "dev.md": ["Shift Left every correction", "When a defect or gap is found", "**When a rule violation is found**"],
    };
    const texts = Object.keys(HEADS).map((file) => [file, readFileSync(path.join(ROOT, "prompts", file), "utf8")] as const);
    for (const [home, heads] of Object.entries(HEADS)) {
      for (const head of heads) {
        for (const [file, text] of texts) assert.equal(text.split(`\n- ${head}`).length - 1, file === home ? 1 : 0, `${head} in ${file}`);
      }
    }
    assert.match(texts[1][1], /^- Customizations:.*do not patch install files/m);
  });
  it("a text kept for later is pointed to once, by a path that is good from any folder", async () => {
    const given = (await promptParts(["interactive.md", "delegation.md", "dev.md"], ROOT)).map((part) => part.text).join("\n");
    assert.doesNotMatch(given, /\{prompts\}/);
    const named = [...given.matchAll(/[^\s`(]+\/prompts\/[\w/-]+\.md/g)].map(([file]) => file);
    for (const file of named) assert.ok(path.isAbsolute(file) && existsSync(file), file);
    const later = named.filter((file) => file.includes("/on-demand/")).map((file) => path.basename(file));
    assert.deepEqual(later.sort(), readdirSync(path.join(ROOT, "prompts", "on-demand")).sort());
    for (const file of later) {
      // Nothing puts the path in there: it is read as it is.
      assert.doesNotMatch(readFileSync(path.join(ROOT, "prompts", "on-demand", file), "utf8"), /\{prompts\}/);
    }
  });
  it("only an orche tab is the user's own; a tab for decided work is opened like a subagent", () => {
    const text = readFileSync(path.join(ROOT, "prompts", "on-demand", "fresh-session-handover.md"), "utf8");
    assert.match(text, /category: `orche`, the only chat the user talks in/);
    assert.doesNotMatch(text, /category: this session's own/);
    assert.match(text, /`model-router\.origin: delegated`/);
    assert.doesNotMatch(text, /set to `root`/);
    // `create_agent` refuses an argument it does not know. Detached: not a subagent of the chat it comes from, nor archived with it.
    assert.match(text, /`detached: true`/);
    assert.doesNotMatch(text, /notifyOnFinish/);
    // What reports back to an agent is not written for the user.
    assert.match(text, /"reply in Korean" only when the user reads the new tab.*`detached: false`.*replies in English/);
    // Same-topic handover stays in the current workspace as a new tab; only a new topic or separate work creates a workspace.
    assert.match(text, /Same topic.*omit `workspaceId`/);
    assert.match(text, /New topic.*`create_workspace`/);
    assert.doesNotMatch(text, /never omit `workspaceId`/);
  });
  it("a file that is missing is logged, and the session opens with the rest", async (t) => {
    const errors = t.mock.method(console, "error", () => {}).mock;
    const parts = await promptParts(["no-such-file.md", "dev.md"], ROOT);
    assert.deepEqual(parts.map((part) => part.id), ["prompts/dev.md"]);
    assert.match(String(errors.calls[0].arguments[0]), /prompts\/no-such-file\.md skipped/);
  });
});

it("the plugin's folder is the one Paseo's config names, else the usual one", (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "model-router-dir-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  assert.match(pluginDir(home), /paseo-model-router$/);
  for (const [config, expected] of [[{ plugins: { "model-router": { path: ROOT } } }, ROOT], [{ plugins: {} }, pluginDir(path.join(home, "none"))]] as const) {
    writeFileSync(path.join(home, "config.json"), JSON.stringify(config));
    assert.equal(pluginDir(home), expected);
  }
});
