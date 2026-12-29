import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const WRAP = fileURLToPath(new URL("./exec-wrap.mjs", import.meta.url));
const BASE = fileURLToPath(new URL("../.tmp", import.meta.url));
mkdirSync(BASE, { recursive: true });
const dir = mkdtempSync(path.join(BASE, "exec wrap & (x)-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const echo = path.join(dir, "echo args.mjs");
writeFileSync(echo, "console.log(JSON.stringify(process.argv.slice(2))); process.exitCode = 7;");

const run = (args, env = process.env) =>
  new Promise((resolve) => execFile(process.execPath, [WRAP, ...args], { env }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr })));

const ARGS = ["a b", "", "x&calc", "p|q", "<in>", "^", "%PATH%", "!x!", 'say "hi"', "back\\slash\\", "(1)", "가", "--port", "0"];

describe("the wrap that changes nothing", () => {
  it("hands a program its arguments as they are, and its exit code back", async () => {
    const { code, stdout } = await run([process.execPath, echo, ...ARGS]);
    assert.deepEqual([JSON.parse(stdout), code], [ARGS, 7]);
  });
  it("does the same through a script of npm's kind, found by its bare name", { skip: process.platform !== "win32" }, async () => {
    writeFileSync(path.join(dir, "shim-probe.cmd"), `@ECHO off\r\n"${process.execPath}" "%~dp0echo args.mjs" %*\r\n`);
    const key = Object.keys(process.env).find((name) => name.toLowerCase() === "path");
    const { code, stdout } = await run(["shim-probe", ...ARGS], { ...process.env, [key]: `${dir};${process.env[key]}` });
    assert.deepEqual([JSON.parse(stdout), code], [ARGS, 7]);
  });
  it("fails for a program that is not there, and for none", async () => {
    const missing = await run([path.join(dir, "none.exe")]);
    assert.equal(missing.code, 127);
    assert.match(missing.stderr, /exec-wrap: .*ENOENT/);
    assert.notEqual((await run([])).code, 0);
  });
});
