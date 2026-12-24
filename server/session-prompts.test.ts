import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CATEGORIES } from "../shared/policy.ts";
import type { Audience } from "../shared/session-category.ts";
import { pluginDir } from "./paseo/plugin-dir.ts";
import { promptFiles, sessionPrompts } from "./session-prompts.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const AUDIENCES: Audience[] = ["none", "queue", "helper", "delegated", "root"];

describe("the text a session is given", () => {
  it("every file named for any session is there and holds text, and every file there is given to some session", () => {
    const named = new Set(AUDIENCES.flatMap((audience) => CATEGORIES.flatMap((category) => promptFiles(audience, category))));
    for (const file of named) {
      const full = path.join(ROOT, "prompts", file);
      assert.ok(existsSync(full) && readFileSync(full, "utf8").trim().length > 0, file);
    }
    assert.deepEqual([...named].sort(), readdirSync(path.join(ROOT, "prompts")).sort());
  });
  it("goes by who the session answers to and by its category", () => {
    const table = (audience: Audience) => CATEGORIES.map((category) => promptFiles(audience, category).join(" "));
    assert.deepEqual(table("root"), ["interactive.md delegation.md dev.md", "interactive.md", "interactive.md", "interactive.md delegation.md"]);
    for (const audience of ["delegated", "helper"] as const) assert.deepEqual(table(audience), ["dev.md", "", "", ""]);
    assert.deepEqual(table("queue"), ["dev.md", "dev.md", "dev.md", "dev.md"]);
    assert.deepEqual(table("none"), ["", "", "", ""]);
  });
  it("a queue worker is told the engineering principles and nothing else", async () => {
    const texts = await sessionPrompts("queue", "dev", ROOT);
    assert.equal(texts.length, 1);
    assert.match(texts[0].text, /^- Engineering principles/);
  });
  it("all but development are pointed to its rules, by a path that is good from any folder", async () => {
    for (const category of CATEGORIES) {
      const [{ text: line }] = await sessionPrompts("root", category, ROOT);
      assert.match(line, new RegExp(`^Session category: ${category}\\.`));
      const file = /read (.+dev\.md) first/.exec(line)?.[1];
      if (category === "dev") assert.equal(file, undefined);
      else assert.ok(file && path.isAbsolute(file) && existsSync(file), line);
    }
  });
  it("every paragraph of the standing rules is in one of the two files for the user's chats", () => {
    const text = ["interactive.md", "delegation.md"].map((file) => readFileSync(path.join(ROOT, "prompts", file), "utf8")).join("");
    for (const head of ["Customizations:", "Orchestrator-level rules", "Model and provider selection", "Scheduling", "Role separation", "Premise-Breaker on refactoring/optimization loops", "Knowledge-gap issues", "Post-plan wrap-up", "Fresh-session handover"]) {
      assert.equal(text.split(`\n- ${head}`).length, 2, head);
    }
  });
  it("a handover tab keeps the category of the chat it comes from and is the user's own", () => {
    const text = readFileSync(path.join(ROOT, "prompts", "interactive.md"), "utf8");
    assert.match(text, /category: this session's own/);
    assert.match(text, /`model-router\.origin` set to `root`/);
    // `create_agent` refuses an argument it does not know. Detached: not a subagent of the chat it comes from, nor archived with it.
    assert.match(text, /`detached: true`/);
    assert.doesNotMatch(text, /notifyOnFinish/);
  });
  it("a file that is missing is logged, and the session opens with the rest", async (t) => {
    const errors = t.mock.method(console, "error", () => {}).mock;
    const texts = await sessionPrompts("delegated", "dev", path.join(ROOT, "no-such-folder"));
    assert.equal(texts.length, 1);
    assert.match(String(errors.calls[0].arguments[0]), /prompts\/dev\.md skipped/);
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
