import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CATEGORIES } from "../shared/policy.ts";
import { pluginDir } from "./paseo/plugin-dir.ts";
import { categoryPart, promptParts } from "./session-prompts.ts";
import { outside } from "./outside.ts";
import { testOutside } from "./test-folder.ts";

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
      "interactive.md": ["Scheduling", "Standing memory", "**What investigation can settle", "When the user corrects you or you find your own error"],
      "delegation.md": ["**Hand over the goal, not the method**", "**Plan first when a wrong start is costly**"],
      "dev.md": ["Shift Left every correction", "When a defect or gap is found", "**When a rule violation is found**"],
    };
    const texts = Object.keys(HEADS).map((file) => [file, readFileSync(path.join(ROOT, "prompts", file), "utf8")] as const);
    for (const [home, heads] of Object.entries(HEADS)) {
      for (const head of heads) {
        for (const [file, text] of texts) assert.equal(text.split(`\n- ${head}`).length - 1, file === home ? 1 : 0, `${head} in ${file}`);
      }
    }
  });
  it("a file named in a text is named by a path that is good from any folder", async () => {
    const given = (await promptParts(["interactive.md", "delegation.md", "dev.md"], ROOT)).map((part) => part.text).join("\n");
    assert.doesNotMatch(given, /\{prompts\}/);
    const named = [...given.matchAll(/[^\s`(]+\/prompts\/[\w/-]+\.md/g)].map(([file]) => file);
    assert.ok(named.length > 0);
    for (const file of named) assert.ok(path.isAbsolute(file) && existsSync(file), file);
  });
  it("a file that is missing is logged, and the session opens with the rest", async (t) => {
    const errors = t.mock.method(console, "error", () => {}).mock;
    const parts = await promptParts(["no-such-file.md", "dev.md"], ROOT);
    assert.deepEqual(parts.map((part) => part.id), ["prompts/dev.md"]);
    assert.match(String(errors.calls[0].arguments[0]), /prompts\/no-such-file\.md skipped/);
  });
});

it("the plugin's folder is the one Paseo's config names, else the usual one", () => {
  const { home } = testOutside();
  assert.equal(pluginDir(home), outside().usualPluginDir);
  for (const [config, expected] of [[{ plugins: { "model-router": { path: ROOT } } }, ROOT], [{ plugins: {} }, outside().usualPluginDir]] as const) {
    writeFileSync(path.join(home, "config.json"), JSON.stringify(config));
    assert.equal(pluginDir(home), expected);
  }
});
