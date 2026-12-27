import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

it("no source file of server/, shared/ or client/ but this one has the word `tmpdir`: that folder is on C", () => {
  const files = ["server", "shared", "client"].flatMap((folder) =>
    readdirSync(path.join(ROOT, folder), { recursive: true, encoding: "utf8" }).map((file) => path.join(folder, file)),
  ).filter((file) => /\.tsx?$/.test(file) && path.join(ROOT, file) !== fileURLToPath(import.meta.url));
  assert.ok(files.length > 50, String(files.length));
  assert.deepEqual(files.filter((file) => /\btmpdir\b/.test(readFileSync(path.join(ROOT, file), "utf8"))), []);
});
