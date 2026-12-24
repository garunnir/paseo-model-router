import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CATEGORIES } from "../shared/policy.ts";
import { sessionOf } from "../shared/session-category.ts";
import { createMemoryStore } from "./memory/memory-store.ts";
import { promptFiles, sessionParts } from "./session-parts.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const AUDIENCES = ["queue", "helper", "delegated", "root"] as const;

describe("who is given which prompt files", () => {
  it("every file named for any session is there and holds text, and every file there is given to some session", () => {
    const named = new Set(AUDIENCES.flatMap((audience) => CATEGORIES.flatMap((category) => promptFiles(audience, category))));
    for (const file of named) {
      const full = path.join(ROOT, "prompts", file);
      assert.ok(existsSync(full) && readFileSync(full, "utf8").trim().length > 0, file);
    }
    assert.deepEqual([...named].sort(), readdirSync(path.join(ROOT, "prompts")).sort());
  });
  it("goes by who the session answers to and by its category", () => {
    const table = (audience: (typeof AUDIENCES)[number]) => CATEGORIES.map((category) => promptFiles(audience, category).join(" "));
    assert.deepEqual(table("root"), ["interactive.md delegation.md dev.md", "interactive.md", "interactive.md", "interactive.md delegation.md"]);
    for (const audience of ["delegated", "helper"] as const) assert.deepEqual(table(audience), ["dev.md", "", "", ""]);
    assert.deepEqual(table("queue"), ["dev.md", "dev.md", "dev.md", "dev.md"]);
  });
  it("a queue worker is told the engineering principles and nothing else", async () => {
    const from = { policy: async () => null, roster: async () => null, memory: createMemoryStore(path.join(ROOT, "no-such-file")), dir: ROOT };
    const { parts, tools } = await sessionParts({ ...sessionOf("queue", "dev"), cwd: ROOT }, [], from);
    assert.deepEqual([parts.length, tools], [1, []]);
    assert.match(parts[0].text, /^- Engineering principles/);
  });
});
