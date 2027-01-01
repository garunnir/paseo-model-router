import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { testFolder } from "../server/test-folder.ts";
import { check, placesOf, report } from "./c-drive-check.mjs";

const SCRIPT = fileURLToPath(new URL("c-drive-check.mjs", import.meta.url));

/** A place with a file and a folder in it, beside a folder that is none. */
function placeWith() {
  const home = testFolder();
  const put = (file, size) => {
    mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
    writeFileSync(path.join(home, file), "x".repeat(size));
  };
  put("place/old.txt", 10);
  put("place/cache/a/1", 10);
  put("elsewhere/1", 10);
  const places = [{ dir: path.join(home, "place"), skip: /^system$/ }];
  return { home, put, places, look: (before) => check(places, before), at: (name) => path.join(home, "place", name) };
}

describe("what is new on the boot drive", () => {
  it("names what is new or has grown, and nothing else", async () => {
    const { put, look, at } = placeWith();
    const first = await look();
    assert.deepEqual(first.changes, []);
    put("place/planted/deep/2", 500);
    put("place/cache/a/2", 30);
    put("place/system/3", 900);
    const { changes, now } = await look(first.now);
    assert.deepEqual(changes.map(({ path: file, isNew, grown, files }) => [file, isNew, grown, files]), [[at("planted"), true, 500, 1], [at("cache"), false, 30, 2]]);
    assert.deepEqual((await look(now)).changes, []);
  });
  it("says so when more files hold fewer bytes", async () => {
    const { put, places, look } = placeWith();
    put("place/cache/a/1", 3_000_000);
    const { now } = await look();
    put("place/cache/a/1", 1);
    put("place/cache/a/2", 1);
    const result = await look(now);
    assert.match(report(result, 1, places), /grown -3\.0 MB \(now 0\.0 MB, 2 files/);
  });
  it("follows no junction, neither in a place nor to one", async () => {
    const { home, put, look, at } = placeWith();
    const { now } = await look();
    symlinkSync(path.join(home, "elsewhere"), at("link"), "junction");
    symlinkSync(path.join(home, "elsewhere"), at("cache/link"), "junction");
    put("elsewhere/2", 5000);
    assert.deepEqual((await look(now)).changes, []);
    const linked = await check([{ dir: at("link") }]);
    assert.deepEqual([linked.skipped, linked.now], [[at("link")], {}]);
  });
  it("a place that was not there before is new when it comes, and what is gone is no change", async () => {
    const { home, put, look, at } = placeWith();
    const later = [{ dir: path.join(home, "later") }];
    const { now } = await check(later);
    put("later/1", 5);
    assert.equal((await check(later, now)).changes.length, 1);
    const before = await look();
    rmSync(at("old.txt"));
    assert.deepEqual((await look(before.now)).changes, []);
  });
  it("the command finds a planted file, deletes nothing and names nobody", async () => {
    const { home, put, at } = placeWith();
    const state = path.join(home, "state.json");
    const run = (file = state) => promisify(execFile)(process.execPath, [SCRIPT, "--state", file, "--place", path.join(home, "place")]);
    assert.match((await run()).stdout, /First run/);
    put("place/planted.bin", 2_000_000);
    const { stdout } = await run();
    assert.match(stdout, /1 new or grown[^]*new +\+2\.0 MB \(now 2\.0 MB, 1 files, last change \d{4}-\d\d-\d\d \d\d:\d\d\) .*planted\.bin/);
    assert.match(stdout, /Who wrote these files is not known/);
    assert.ok(existsSync(at("planted.bin")) && existsSync(at("old.txt")));
    writeFileSync(state, "{ broken");
    await assert.rejects(run(), /cannot be read/);
    assert.equal(readFileSync(state, "utf8"), "{ broken");
    await assert.rejects(run("C:\\Windows\\c-drive-check.json"), /the state would be on C:/);
    assert.ok(!existsSync("C:\\Windows\\c-drive-check.json"));
  });
  it("of the root, Windows' own folders are left out", () => {
    const [{ skip }] = placesOf("C:\\Users\\x");
    assert.deepEqual(["Windows", "Users", "pagefile.sys", "$Recycle.Bin", "Program Files (x86)", "fid", "Temp", "Windows-old-notes"].filter((name) => !skip.test(name)), ["fid", "Temp", "Windows-old-notes"]);
  });
});
