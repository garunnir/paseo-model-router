import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { testFolder } from "../test-folder.ts";
import { createFileTools, globFits } from "./file-tools.ts";

const cwd = testFolder();
const write = (file: string, content: string | Uint8Array) => {
  mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  writeFileSync(path.join(cwd, file), content);
};
const tools: Record<string, any> = createFileTools();
const call = async (name: string, input: object, signal = new AbortController().signal) => {
  const { text, isError = false } = await tools[name].execute(tools[name].input.parse(input), { agent: { cwd }, signal });
  return { text, isError };
};
/** In an order of its own: the tools give that of the disk. */
const linesOf = async (name: string, input: object) => (await call(name, input)).text.split("\n").sort();

write("a.md", "one\r\ntwo\n셋\n");
write("src/b.ts", "const Two = 2;\n");
write("src/deep/c.ts", "two two\n");
write("src/deep/d.cs", "// two\n");
write("node_modules/x/two.ts", "two\n");
write("Library/two.ts", "two\n");
write("binary.bin", new Uint8Array([116, 119, 111, 0]));
write("latin.txt", new Uint8Array([116, 119, 111, 0xe9]));
write("empty.txt", "");
write("long.txt", `${"x".repeat(5_000)}needle\n`);
write("big.txt", "0123456789\n".repeat(20_000));

describe("read_file", () => {
  it("gives numbered lines, a part of them, and how to go on", async () => {
    assert.equal((await call("read_file", { path: "a.md" })).text, "1\tone\n2\ttwo\n3\t셋");
    assert.equal((await call("read_file", { path: path.join(cwd, "a.md"), offset: 2, limit: 1 })).text, "2\ttwo\n(There is more. Go on with offset 3.)");
    assert.equal((await call("read_file", { path: "empty.txt" })).text, "(The file is empty.)");
  });
  it("cuts a long line and stops at the size of an answer", async () => {
    assert.ok((await call("read_file", { path: "long.txt" })).text.length < 1_100);
    write("wide.txt", `${"가".repeat(900)}\n`.repeat(100));
    const { text } = await call("read_file", { path: "wide.txt" });
    assert.ok(Buffer.byteLength(text) < 66_000);
    const next = Number(/offset (\d+)/.exec(text)?.[1]);
    assert.match((await call("read_file", { path: "wide.txt", offset: next })).text, new RegExp(`^${next}\t`));
  });
  it("takes a file of line ends alone in its stride", async () => {
    write("ends.txt", "\n".repeat(4 * 1024 * 1024));
    const before = performance.now();
    assert.match((await call("read_file", { path: "ends.txt", offset: 4_000_000, limit: 2 })).text, /^4000000\t\n4000001\t\n\(There is more/);
    assert.ok(performance.now() - before < 2_000);
  });
  it("refuses what is no text file, too large, or on the network", async () => {
    write("huge.txt", new Uint8Array(4 * 1024 * 1024 + 1).fill(97));
    for (const [file, why] of [["binary.bin", /not UTF-8/], ["latin.txt", /not UTF-8/], ["src", /not a file|EISDIR/], ["none.txt", /ENOENT/], ["huge.txt", /at most/]] as const) {
      const { text, isError } = await call("read_file", { path: file });
      assert.ok(isError, file);
      assert.match(text, why);
    }
    assert.match((await call("read_file", { path: "a.md", offset: 9 })).text, /has 3 lines/);
    if (process.platform !== "win32") return;
    for (const file of ["\\\\host\\share\\a.md", "//host/share/a.md", "\\\\.\\pipe\\x"]) {
      for (const name of ["read_file", "search_files", "list_files"]) assert.match((await call(name, { path: file, text: ["a"] })).text, /network and device paths/);
    }
  });
});

describe("search_files", () => {
  it("finds literal text below a folder, passing over what is no text and the folders nobody means", async () => {
    assert.deepEqual(await linesOf("search_files", { text: ["two"] }), ["a.md:2\ttwo", "src/deep/c.ts:1\ttwo two", "src/deep/d.cs:1\t// two"]);
    assert.deepEqual(await linesOf("search_files", { text: ["two"], ignoreCase: true, glob: "src/**/*.ts" }), ["src/b.ts:1\tconst Two = 2;", "src/deep/c.ts:1\ttwo two"]);
    assert.deepEqual(await linesOf("search_files", { text: ["(a+)+$", "셋"] }), ["a.md:3\t셋"]);
    assert.equal((await call("search_files", { text: ["(a+)+$"] })).text, "Nothing found.");
  });
  it("searches one file, or a folder it would pass over, when that is named", async () => {
    assert.deepEqual(await linesOf("search_files", { text: ["two"], path: "a.md" }), ["a.md:2\ttwo"]);
    assert.deepEqual(await linesOf("search_files", { text: ["two"], path: "node_modules" }), ["x/two.ts:1\ttwo"]);
    assert.ok((await call("search_files", { text: ["two"], path: "binary.bin" })).isError);
  });
  it("shows the place in a long line, and stops at the limit", async () => {
    assert.match((await call("search_files", { text: ["needle"], path: "long.txt" })).text, /…x+needle$/);
    const found = await linesOf("search_files", { text: ["0123"], path: "big.txt", limit: 3 });
    assert.equal(found.length, 4);
    assert.match(found[0], /There is more/);
  });
});

describe("list_files", () => {
  it("shows a folder, or the files below it by a glob", async () => {
    assert.deepEqual(await linesOf("list_files", { path: "src" }), ["b.ts", "deep/"]);
    assert.deepEqual(await linesOf("list_files", { glob: "*.ts" }), ["src/b.ts", "src/deep/c.ts"]);
    assert.deepEqual(await linesOf("list_files", { path: "src", glob: "*.ts", limit: 1 }), ["(There is more. Narrow the path or the glob.)", "b.ts"]);
    assert.ok((await call("list_files", { path: "none" })).isError);
  });
  it("does not go through a link to a folder", async () => {
    symlinkSync(cwd, path.join(cwd, "src", "loop"), "junction");
    assert.deepEqual(await linesOf("list_files", { glob: "**/c.ts" }), ["src/deep/c.ts"]);
  });
  it("a link that is named leads to the file itself, and not to the network", async () => {
    assert.deepEqual(await linesOf("list_files", { path: "src/loop/src/deep" }), ["c.ts", "d.cs"]);
    if (process.platform !== "win32") return;
    try {
      symlinkSync("\\\\localhost\\C$\\Windows", path.join(cwd, "away"), "dir");
    } catch {
      return; // Windows lets only some users make one.
    }
    for (const name of ["list_files", "search_files"]) assert.ok((await call(name, { path: "away", text: ["a"] })).isError);
    assert.ok((await call("read_file", { path: "away/win.ini" })).isError);
  });
  it("ends when the call is cancelled", async () => {
    const stopped = new AbortController();
    stopped.abort();
    for (const input of [{}, { glob: "*" }]) assert.deepEqual(await call("list_files", input, stopped.signal), { text: "Not done: stopped", isError: true });
  });
  it("stops after its time and says so", async (t) => {
    let now = 0;
    t.mock.method(Date, "now", () => (now += 6_000));
    for (const input of [{}, { glob: "*" }]) assert.match((await call("list_files", input)).text, /Stopped after 10 seconds/);
  });
});

it("globs", () => {
  for (const [file, glob, fits] of [
    ["a/b/c.ts", "*.ts", true], ["a/b/c.ts", "a/*.ts", false], ["a/b/c.ts", "a/**/*.ts", true], ["a/c.ts", "a/**/*.ts", true], ["a/b/c.ts", "**/b/**", true],
    ["a/b/c.ts", "a/b", false], ["a/b/c.ts", "a/?/c.*", true], ["a.ts", "**/a.ts", true], ["a.tsx", "*.ts", false], ["a+b.ts", "a+b.*", true],
    [`${"a".repeat(5_000)}b`, `${"*a".repeat(90)}c`, false],
  ] as const) assert.equal(globFits(file, glob), fits, `${file.slice(0, 20)} ${glob.slice(0, 20)}`);
});
