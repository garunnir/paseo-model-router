// The rules on the rows of a premise block. The four mistakes they were made for are replayed in `plugin.test.ts`, through the tools.

import assert from "node:assert/strict";
import fs, { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import fsPromises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { addAbortSignal, Readable } from "node:stream";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { testFolder } from "../test-folder.ts";
import { checkEnd, checkPremises, havePremises, LIMITS, premisesAtPick } from "./premises.ts";

const root = testFolder();
const folder = path.join(root, "values");
beforeEach(() => mkdirSync(folder));
afterEach(() => rmSync(folder, { recursive: true, force: true }));
const measured = (unit: string, text: string | unknown[]) => writeFileSync(path.join(folder, `${unit}.values.json`), typeof text === "string" ? text : JSON.stringify({ v: 1, unit, values: text }));

const value = (name: string, of: number, more: object = {}) => ({ name, side: "new", stat: "max", value: of, unit: "m", ...more });
const block = (...rows: string[]) => ["```premise", `values ${folder}`, "scope Assets/Map/**", ...rows, "```"].join("\n");
const RAY = "assume C.ray | max | 225 m ±10%";
const KILL = "kill C.ray | max | now 700 m | stop > 300 m | t.values.json";
const today = (of = 700) => measured("t", [value("C.ray", of, { side: "now" })]);
const INSIDE = "cause C.ray | Assets/Map/Ray.cs:3";
const OUTSIDE = "cause C.ray | Assets/Camera/View.cs:87";
const [byAgent, byUser] = [async () => false, async () => true];
const write = async (before: string | null, after: string, typed = byAgent) => {
  const { refusal, note } = await checkPremises(before, after, "me", typed);
  if (refusal) throw new Error(refusal);
  return note;
};
const passes = async (before: string | null, after: string, typed = byAgent) => void (await write(before, after, typed));
const refuses = (before: string | null, after: string, says: RegExp, typed = byAgent) => assert.rejects(write(before, after, typed), says);
const picks = async (page: string) => (await premisesAtPick(page, false))!;

describe("a measurement against its row", () => {
  it("fits within the tolerance, and one value outside is enough not to", async () => {
    measured("u", [value("C.ray", 202.5), value("C.ray", 247.5)]);
    assert.equal(await write(null, block(RAY)), "");
    measured("u", [value("C.ray", 225), value("C.ray", 248)]);
    assert.match(await write(null, block(RAY)), /assumed 225 m ±10% max, measured 248 m max \(u\.values\.json\)/);
  });
  it("in another unit or of another statistic it is a mismatch, also beside one that fits", async () => {
    for (const other of [{ unit: "km", value: 0.225 }, { stat: "mean" }, { stat: "MAX", value: 667 }]) {
      for (const beside of [[], [value("C.ray", 225)]]) {
        measured("u", [...beside, value("C.ray", 225, other)]);
        assert.ok((await picks(block(RAY))).refusal);
        assert.match(await write(null, block(RAY)), /C\.ray: assumed .*Until then: no dev pick that builds/);
        for (const cause of [INSIDE, "cause C.ray | open:u2"]) {
          assert.doesNotMatch(await write(null, block(RAY, cause)), /assumed/);
          assert.equal((await picks(block(RAY, cause))).refusal, undefined);
        }
      }
    }
  });
  it("that is not valid, of today or of another name does not count as measured; the name in no row is shown", async () => {
    measured("u", [value("C.ray", 667, { valid: false }), value("C.ray", 667, { side: "now" }), value("C.width", 1)]);
    const note = await write(null, block(RAY));
    assert.match(note, /Not measured yet: C\.ray/);
    assert.match(note, /in no row: C\.width/);
    const { refusal, notes } = await picks(block(RAY));
    assert.equal(refusal, undefined);
    assert.match(notes.join(), /Not measured yet: C\.ray max in m\. Tell the unit/);
  });
  it("past a kill line holds the picks for building and is told at a write; on the line does neither", async () => {
    today();
    const LINE = KILL.replace("300", "700");
    measured("u", [value("C.ray", 700)]);
    const LOW = LINE.replace("> 700", "< 700");
    for (const line of [LINE, LOW]) {
      assert.equal(await write(null, block(line)), "");
      assert.deepEqual(await picks(block(line)), { notes: [] });
    }
    for (const [line, of, says] of [[LINE, 700.001, "> 700 m max was passed, 700.001 m"], [LOW, 699.999, "< 700 m max was passed, 699.999 m"]] as const) {
      measured("u", [value("C.ray", of)]);
      const passed = `C.ray: kill line ${says} max (u.values.json). Only the user lifts it, by moving or removing the line in a turn started by a message they typed; no cause or review does`;
      const warning = `${passed}. Until then: no dev pick that builds`;
      assert.equal(await write(null, block(line)), `\nPremise block:\n- ${warning}`);
      // The refusal says once that nobody builds.
      assert.deepEqual(await picks(block(line)), { refusal: `Nobody was picked: the premise block of your work page is unresolved, so no dev pick that builds. Read-only and orche picks pass.\n- ${passed}`, notes: [] });
      assert.deepEqual(await premisesAtPick(block(line), true), { notes: [warning] });
    }
  });
  it("past a kill line it stays so whatever cause, review or later value there is; another unit or statistic passes none", async () => {
    today();
    measured("u", [value("C.ray", 667)]);
    measured("v", [value("C.ray", 1)]);
    for (const rows of [[], [INSIDE], ["cause C.ray | open:u2"], [OUTSIDE, "review Assets/Camera/View.cs:87 | x"]]) assert.match((await picks(block(KILL, ...rows))).refusal ?? "", /kill line > 300 m max was passed, 667 m/);
    const { refusal = "" } = await picks(block(KILL, RAY, OUTSIDE));
    assert.match(refusal, /kill line[^]*Review due/);
    for (const other of [{ valid: false }, { side: "now" }]) {
      measured("u", [value("C.ray", 667, other)]);
      assert.equal((await picks(block(KILL))).refusal, undefined);
    }
    for (const other of [{ unit: "km" }, { stat: "mean" }]) {
      measured("u", [value("C.ray", 667, other)]);
      const { refusal } = await picks(block(KILL));
      assert.match(refusal ?? "", /Add `cause C\.ray/);
      assert.doesNotMatch(refusal ?? "", /was passed/);
    }
  });
  it("past a kill line it holds also beside a file or a row that cannot be read, and both are told", async () => {
    today();
    measured("u", [value("C.ray", 667)]);
    const bad = path.join(folder, "bad.values.json");
    for (const [page, why, isBroken] of [[block(KILL, RAY), /not checked: bad\.values\.json/, true], [block(KILL, RAY, "assume C.x"), /not checked: assume C\.x: no statistic/, false]] as const) {
      if (isBroken) measured("bad", "{");
      else rmSync(bad);
      if (isBroken) assert.match(await write(block(KILL), block(KILL)), /was passed, 667 m.*Until then: no dev pick that builds\n- Values not read: bad\.values\.json/);
      const { refusal = "" } = await picks(page);
      assert.match(refusal, /was passed, 667 m/);
      // What stops nobody while something cannot be read is not given as a reason.
      assert.doesNotMatch(refusal, /assumed/);
      const { refusal: none, notes } = (await premisesAtPick(page, true))!;
      assert.deepEqual([none, notes.length], [undefined, 2]);
      assert.match(notes[0], /was passed, 667 m.*Until then: no dev pick that builds$/);
      assert.match(notes[1], why);
    }
  });
});

describe("what is read of the folder a page names", () => {
  const says = async (why: RegExp) => {
    assert.match(await write(null, block(RAY)), why);
    const { refusal, notes } = await picks(block(RAY));
    assert.equal(refusal, undefined);
    assert.match(notes.join(), why);
  };
  it("a file that cannot be read is told with the reason; a mark at the start of a file is no fault", async () => {
    measured("u", `\uFEFF${JSON.stringify({ v: 1, unit: "u", values: [value("C.ray", 225)] })}`);
    assert.equal(await write(null, block(RAY)), "");
    for (const [text, why] of [["{", /u\.values\.json: .*JSON/], ['{"v":2,"unit":"u","values":[]}', /u\.values\.json: v\W/], ['{"v":1,"unit":"u","values":[{"name":"C.ray"}]}', /u\.values\.json: values\.0\./]] as const) {
      measured("u", text);
      await says(why);
    }
  });
  it("no more than the limits, whatever is there", async () => {
    measured("u", `[${" ".repeat(LIMITS.fileBytes)}]`);
    await says(/u\.values\.json: more than 65536 bytes/);
    measured("u", Array.from({ length: LIMITS.rows }, () => value("C.ray", 225)));
    assert.equal(await write(null, block(RAY)), "");
    measured("v", [value("C.ray", 225)]);
    await says(/more than 500 rows/);
    for (let at = 0; at < LIMITS.files; at += 1) measured(`w${at}`, []);
    await says(/more than 50 values files/);
    rmSync(folder, { recursive: true });
    mkdirSync(folder);
    for (let at = 0; at <= LIMITS.entries; at += 1) writeFileSync(path.join(folder, `${at}.log`), "");
    await says(/more than 2000 entries/);
  });
  it("no link, and no folder of another machine", async () => {
    symlinkSync(root, path.join(folder, "u.values.json"), "junction");
    await says(/u\.values\.json is no regular file/);
    for (const other of ["\\\\server\\share", "//server/share", "\\\\.\\C:", "relative/folder"]) {
      const page = block(RAY).replace(`values ${folder}`, `values ${other}`);
      await refuses(null, page, /values: no full path of a local folder/);
      assert.match((await picks(page)).notes.join(), /not checked: values: no full path/);
    }
  });
  it("rows that are not valid count for the limit too, and past it nothing is taken as measured", async () => {
    measured("u", Array.from({ length: LIMITS.rows }, () => value("C.ray", 225, { valid: false })));
    measured("v", [value("C.ray", 667)]);
    await says(/more than 500 rows/);
    measured("u", Array.from({ length: 20_000 }, () => 1));
    await says(/more than 500 rows/);
  });
  it("a folder that is a link is not followed, and a full path has a drive", async () => {
    measured("u", [value("C.ray", 225)]);
    const link = path.join(root, "link");
    symlinkSync(folder, link, "junction");
    const page = block(RAY).replace(folder, link);
    assert.match((await picks(page)).notes.join(), /not checked: .*link is no folder/);
    rmSync(link);
    await refuses(null, block(RAY).replace(folder, "/values"), /values: no full path/);
  });
  it("while something cannot be read nobody can tell what is measured, so only the user moves a number", async () => {
    measured("u", "{");
    await refuses(block(RAY), block(RAY.replace("225", "667")), /assume C\.ray: changed or removed/);
    await passes(block(RAY), block(RAY.replace("225", "667")), byUser);
  });
  it("no build is said to be held while the picks pass for want of something to read", async () => {
    measured("u", [value("C.ray", 667)]);
    measured("bad", "{");
    for (const page of [block(RAY), block(RAY, OUTSIDE)]) {
      const note = await write(null, page);
      assert.match(note, /measured 667 m|Review due/);
      assert.match(note, /Values not read: bad\.values\.json/);
      assert.doesNotMatch(note, /no dev pick/);
      assert.equal((await picks(page)).refusal, undefined);
    }
  });
  it("a folder that is late in saying what it is is not opened any more", { timeout: 20_000 }, async () => {
    const alive = setInterval(() => {}, 100);
    let answer = () => {};
    const { lstat } = fsPromises;
    mock.method(fsPromises, "lstat", async (dir: string) => (await new Promise<void>((done) => (answer = done)), lstat(dir)));
    const opened = mock.method(fsPromises, "opendir").mock;
    syncBuiltinESMExports();
    try {
      assert.match((await picks(block(RAY))).notes.join(), /not checked: .*was not read within 2 s/);
      answer();
      await new Promise((done) => setTimeout(done, 100));
      assert.equal(opened.callCount(), 0);
    } finally {
      clearInterval(alive);
      mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
  it("a folder that does not answer is one that cannot be read: only the user moves a number, other writes go on, and nothing is read after that", { timeout: 20_000 }, async () => {
    for (const unit of ["u", "v", "w"]) measured(unit, [value("C.ray", 667)]);
    const alive = setInterval(() => {}, 100);
    const answers: (() => void)[] = [];
    const { opendir } = fsPromises;
    const opened: string[] = [];
    mock.method(fsPromises, "opendir", async (dir: string) => {
      await new Promise<void>((done) => answers.push(done));
      const entries = await opendir(dir);
      return (async function* () {
        for await (const entry of entries) (opened.push(entry.name), yield entry);
      })();
    });
    syncBuiltinESMExports();
    try {
      const [moved, byThem, other] = await Promise.allSettled([write(block(RAY), block(RAY.replace("225", "667"))), write(block(RAY), block(RAY.replace("225", "667")), byUser), write(block(RAY), block(RAY, INSIDE))]);
      assert.match(String((moved as PromiseRejectedResult).reason), /assume C\.ray: changed or removed/);
      for (const written of [byThem, other]) assert.match((written as PromiseFulfilledResult<string>).value, /Values not read: .*was not read within 2 s/);
      assert.equal(answers.length, 3);
      for (const answer of answers) answer();
      await new Promise((done) => setTimeout(done, 100));
      // Each of the three reads stops at the first entry it is given.
      assert.ok(opened.length <= answers.length, String(opened));
    } finally {
      clearInterval(alive);
      mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
  it("a file that does not answer is given up with the folder, and none is opened after it", { timeout: 20_000 }, async () => {
    for (const unit of ["u", "v", "w"]) measured(unit, [value("C.ray", 667)]);
    const alive = setInterval(() => {}, 100);
    const opened: string[] = [];
    mock.method(fs, "createReadStream", (file: string, { signal }: { signal: AbortSignal }) => (opened.push(path.basename(file)), addAbortSignal(signal, new Readable({ read() {} }))));
    syncBuiltinESMExports();
    try {
      assert.match((await picks(block(RAY))).notes.join(), /not checked: .*was not read within 2 s$/);
      await new Promise((done) => setTimeout(done, 100));
      assert.deepEqual(opened, ["u.values.json"]);
    } finally {
      clearInterval(alive);
      mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
  it("a cause is never opened: a path that is not there, or not in the repository, is only outside the scope", async () => {
    measured("u", [value("C.ray", 667)]);
    const due = async (scope: string, cause: string) => Boolean((await picks(block(RAY, `cause C.ray | ${cause}:1`).replace("Assets/Map/**", scope))).refusal);
    for (const [scope, cause, isDue] of [
      ["Assets/Map/**", "Assets/Map/a/None.cs", false], ["Assets/Map", "assets\\map\\None.cs", false], ["Assets/Map/", "./Assets/Map/None.cs", false], ["Assets/Map/B.cs", "Assets/Map/B.cs", false],
      ["Assets/Map/**", "Assets/Map/../Camera/None.cs", true], ["Assets/Map", "../Assets/Map/None.cs", true], ["Assets/Map", path.join(root, "Assets/Map/None.cs"), true], ["Assets/Map", "Assets/Mapping/None.cs", true],
      ["Assets/Map/**", "Assets/Map/a/../None.cs", true], [folder, path.join(folder, "None.cs"), true],
    ] as const) assert.equal(await due(scope, cause), isDue, `${scope} ${cause}`);
    await refuses(null, block(RAY).replace("Map/**", "*/Map"), /scope: a star is only for the end/);
    await refuses(null, block(RAY).replace(" Assets/Map/**", ""), /scope: no folder\. Form/);
  });
  it("a cause with its place is written only beside a scope, wherever that stands; a page saved without one still counts at a pick", async () => {
    measured("u", [value("C.ray", 667)]);
    const bare = (...rows: string[]) => block(...rows).replace("scope Assets/Map/**\n", "");
    await refuses(null, bare(RAY, INSIDE), /cause C\.ray: a cause with its place needs a `scope` row\. Form: `scope /);
    await refuses(bare(RAY, INSIDE), `${bare(RAY, INSIDE)}\nMore.`, /needs a `scope` row/);
    await passes(bare(RAY, INSIDE), bare(RAY, INSIDE, "scope Assets/Map"));
    await passes(null, bare(RAY, "cause C.ray | open:u2"));
    await passes(null, bare(RAY));
    const page = bare(RAY, "assume C.width | max | 1 m ±1%", INSIDE);
    assert.deepEqual((await picks(page)).notes.filter((note) => note.includes("not checked")), []);
    measured("v", [value("C.width", 9)]);
    assert.match((await picks(page)).refusal ?? "", /C\.width/);
  });
});

describe("the user's rows", () => {
  const goal = "goal frame | mean | 58.8 -> 46.0 ms";
  it("a goal, the values and the scope are added freely and changed or removed only by the user", async () => {
    await passes("```premise\ngoal other | mean | 1 ms\n```", block("goal other | mean | 1 ms", goal));
    await passes(block(goal), block(goal, "goal second | max | 3 ms"));
    // Written in another way it is the same.
    await passes(block(goal), block("goal frame | mean | 58.80  →  46 ms | frame.md").replace("Assets/Map/**", "assets\\map"));
    for (const [after, says] of [
      [block("goal frame | mean | 58.8 -> 27.5 ms"), /goal frame: changed or removed\. That takes a turn/], [block("goal frame | p99 | 58.8 -> 46 ms"), /goal frame/], [block(), /goal frame/],
      [block(goal).replace("Assets/Map/**", "Assets"), /scope: changed/], [block(goal).replace(/^values .*\n/m, ""), /values: changed/], ["no block", /goal frame.*\n.*values.*\n.*scope/],
    ] as const) {
      await refuses(block(goal), after, says);
      await passes(block(goal), after, byUser);
    }
    // White space is part of the name of a statistic.
    await refuses(block("goal g | mean A | 3 ms"), block("goal g | meanA | 3 ms"), /goal g/);
  });
  it("an assumption and a kill line change freely until they are measured, then only by the user", async () => {
    today();
    measured("s", [value("C.ray", 700, { side: "now" })]);
    const moves = [[KILL, KILL.replace("t.values", "s.values")], [RAY, RAY.replace("225", "700")], [RAY, RAY.replace("max", "p99")], [RAY, RAY.replace("10%", "300%")], [KILL, KILL.replace("> 300", "> 900")]];
    for (const [from, to] of moves) await passes(block(from), block(to));
    measured("u", [value("C.ray", 230)]);
    for (const [from, to] of moves) {
      await refuses(block(from), block(to), /C\.ray: changed or removed/);
      await passes(block(from), block(to), byUser);
    }
    await passes(block(RAY), block(RAY.replace("225 m", "225.0 m")));
  });
  it("they are removed only by the user, measured or not", async () => {
    today();
    for (const [row, key] of [[RAY, /assume C\.ray: changed or removed/], [KILL, /kill C\.ray: changed or removed/]] as const) {
      for (const isMeasured of [false, true]) {
        if (isMeasured) measured("u", [value("C.ray", 667)]);
        for (const after of [block(), block(row.replace("C.ray", "C.other")), "no block"]) await refuses(block(row), after, key);
        await passes(block(row), block(), byUser);
      }
      rmSync(path.join(folder, "u.values.json"));
    }
    await passes(block(RAY, OUTSIDE, "review Assets/Camera/View.cs:87 | x"), block(RAY));
  });
  it("a page that has any of them is ended only by the user, measured or not; one without them by anyone", async () => {
    const bare = (...rows: string[]) => ["```premise", ...rows, "```"].join("\n");
    for (const [page, rows] of [
      [bare(goal), "goal frame"], [bare(RAY), "assume C.ray"], [bare(KILL), "kill C.ray"], [bare(`values ${folder}`), "values"], [bare("scope Assets"), "scope"], [block(goal, KILL, INSIDE), "goal frame, kill C.ray, values, scope"],
      // What can be read of a block that is broken counts.
      [bare("kill C.x", goal), "goal frame"], [`\`\`\`premise\n${goal}`, "goal frame"],
    ] as const) {
      assert.equal(await checkEnd(page, byAgent), `nothing was deleted, the premise block has rows that are the user's: ${rows}. That takes a turn started by a message the user typed; an answer in a dialog is none`);
      assert.equal(await checkEnd(page, byUser), null);
    }
    const nobody = async () => assert.fail("nobody needs to ask who started the turn");
    for (const page of [bare(), bare(INSIDE), bare(OUTSIDE, "review Assets/Camera/View.cs:87 | x"), bare("kill C.x"), "no block"]) assert.equal(await checkEnd(page, nobody), null);
  });
  it("a row that is there twice counts as the one that can be read, in either order: for an end and past a kill line", async () => {
    today();
    measured("u", [value("C.ray", 667)]);
    const bare = (...rows: string[]) => ["```premise", ...rows, "```"].join("\n");
    for (const [row, broken] of [[goal, "goal frame"], [RAY, "assume C.ray | max"], [KILL, "kill C.ray | max"]]) {
      for (const rows of [[row, broken], [broken, row], [broken, row, broken]]) {
        assert.match((await checkEnd(bare(...rows), byAgent)) ?? "", /^nothing was deleted, .*: (goal frame|assume C\.ray|kill C\.ray)\. That/, rows.join(" / "));
        await refuses(block(...rows), block(), /: changed or removed/);
        await refuses(null, block(...rows), /there twice/);
      }
    }
    for (const rows of [[KILL, "kill C.ray | max"], ["kill C.ray | max", KILL]]) {
      assert.match((await picks(block(...rows))).refusal ?? "", /was passed, 667 m/);
      const { notes } = (await premisesAtPick(block(...rows), true))!;
      assert.match(notes.join("\n"), /was passed, 667 m[^]*not checked: .*kill C\.ray: there twice/);
    }
  });
  it("who started the turn has to be told: a lookup that fails or is late lets neither a change nor an end through", { timeout: 20_000 }, async () => {
    const alive = setInterval(() => {}, 100);
    try {
      const fails = (err: unknown) => () => Promise.reject(err);
      for (const [typed, why] of [[fails(new Error("no timeline")), "no timeline"], [fails(null), "null"], [fails(undefined), "undefined"], [fails("gone"), "gone"], [fails(Object.create(null)), "no reason given"], [() => new Promise<never>(() => {}), "who started this turn was not told within 2 s"]] as const) {
        const says = new RegExp(`an answer in a dialog is none \\(${why}: try again\\)$`);
        const [ended] = await Promise.all([checkEnd(block(goal), typed), refuses("```premise\nscope a\n```", "no block", says, typed)]);
        assert.match(ended ?? "", says);
      }
    } finally {
      clearInterval(alive);
    }
  });
});

describe("a kill line", () => {
  it("is refused when its source does not hold today's value, or not that one alone; one that stays is not looked at again", async () => {
    today();
    await passes(null, block(KILL));
    today(10);
    await passes(block(KILL), block(KILL, RAY));
    await refuses(null, block(KILL), /kill C\.ray: now 700 m, but t\.values\.json has 10 m/);
    measured("t", [value("C.ray", 700, { side: "now" }), value("C.ray", 10, { side: "now" })]);
    await refuses(null, block(KILL), /t\.values\.json has 700 m, 10 m/);
    measured("t", [value("C.other", 700, { side: "now" })]);
    await refuses(null, block(KILL), /t\.values\.json has no such value/);
    measured("t", "{");
    await refuses(null, block(KILL), /now 700 m, but values cannot be read: t\.values\.json/);
    rmSync(path.join(folder, "t.values.json"));
    await refuses(null, block(KILL), /t\.values\.json is not in the `values` folder/);
  });
});

describe("a review", () => {
  it("is of one cause: another cause calls for another", async () => {
    measured("u", [value("C.ray", 667)]);
    const done = block(RAY, OUTSIDE, "review Assets/Camera/View.cs:87 | x");
    assert.equal(await write(null, done), "");
    assert.equal((await picks(done)).refusal, undefined);
    const other = done.replace("| Assets/Camera/View.cs:87", "| Assets/Camera/View.cs:12");
    assert.match((await picks(other)).refusal ?? "", /View\.cs:12, is outside the scope/);
    assert.match(await write(done, other), /Review due/);
    const own = block(RAY, OUTSIDE, "review Assets/Camera/View.cs:87 | me");
    await refuses(null, own, /that is yourself/);
    await refuses(done, own, /that is yourself/);
    // Written by the session before this one, which had it from this one.
    await passes(own, `${own}\nMore.`);
  });
});

describe("the form of the block", () => {
  it("all that is wrong is told at once, with the form of each row", async () => {
    measured("u", [value("C.ray", 667)]);
    await assert.rejects(write(null, block(KILL, "review a.cs:1 | me", "kill C.y | max | now 1 m | stop > 2 s | u.values.json")), /has 3 problems[^]*kill C\.y: no one unit for both numbers[^]*kill C\.ray: now 700 m[^]*yourself/);
    const page = ["```premise", "values relative/folder", "technique C", "goal C", "assume the ray | max | 3 m", "kill C.x", "try C | kept", "review C", "cause D | open:x", "cause D | open:y", "```"].join("\n");
    await assert.rejects(write(null, page), ({ message }: Error) => {
      for (const says of [/has 8 problems/, /no full path/, /"technique C" is no row/, /goal C: no statistic, no target number/, /assume the ray: no name in one word.*±<n>%/, /kill C\.x: no statistic.*no today's value/, /"try C \| kept" is no row/, /review C: no path and line.*no agent ID/, /cause D: there twice/]) assert.match(message, says);
      return true;
    });
  });
  it("a number without its unit is refused, never read as another number", async () => {
    today();
    for (const row of ["goal G | max | 10 -> 0.588", "goal G | max | 0.588", "assume C.x | max | 225.0 ±10%", KILL.replace("now 700 m", "now 700.0"), KILL.replace("> 300 m", "> 300.5")]) await refuses(null, block(row), /no unit of/);
    for (const row of ["goal G | max | 10 -> 0.588 ms", "goal G | max | -0.5 m per s", "assume C.x | max | 225.0 m ± 10 %", KILL.replace("now 700 m", "now 700.0 m")]) await passes(null, block(row));
    for (const row of ["goal G | max | ten ms", "goal G | max | x -> 5 ms", "goal G | max |", "assume C.x | max | 5 m", "assume C.x | max | 5 m ±x%", "assume C.x | max | 5 m ±1e999%", "assume C.x | max | 5 m ±10%±50%", "assume C.x | max | 5 m ±-1%", KILL.replace("stop > 300", "stop 300")]) await refuses(null, block(row), /: no /);
  });
  it("no character breaks the reading of a row", async () => {
    for (const odd of ["\u2028", "\u2029", "\u0085", "\u000b", "\r", "\0"]) {
      for (const row of [`goal X | max | 5 ms${odd}x`, `goal${odd}X | max | 5 ms`, odd, `${odd}goal X`]) {
        const said = await write(null, block(row)).catch((err: Error) => err.message);
        assert.match(said || "the premise block", /the premise block/, JSON.stringify(row));
      }
      // Without a block nothing of it is read at all.
      for (const text of [`goal X${odd}| max`, `\`\`\`premise${odd}x\ngoal X`]) assert.equal(await premisesAtPick(text, false), null);
    }
  });
  it("a field is what its place says, whatever it looks like", async () => {
    await passes(null, block("goal G | 95th | 10 ms", "goal H | now 3 ms | 1 ms"));
    await refuses(null, block("kill C.x | max |  | stop > 3 ms | u.values.json"), /kill C\.x: no today's value\. Form/);
  });
  it("an empty block is answered with every row there is; one that is not closed is refused; two count as one", async () => {
    await refuses(null, "```premise\n```", /the block is empty.*values.*scope.*goal.*assume.*kill.*cause.*review/);
    await refuses(null, "```premise\nscope a", /not closed/);
    await refuses(null, `${block(INSIDE)}\n\`\`\`premise\n${INSIDE}\n\`\`\``, /cause C\.ray: there twice/);
  });
  it("text without a block is left alone, a block shown inside another fence too", async () => {
    for (const text of ["a `premise` row", "```text\nkill x\n```\n    ```premise", "````md\n```premise\nkill x\n```\n````", "~~~\n```premise\nkill x\n~~~", "~~~~text\n~~~md `example`\n```premise\nkill x\n```\n~~~\n~~~~", "~~~md `example`\n```premise\nkill x\n```\n~~~", "```premises\n```", "```premise \nkill x\n```", " ```premise\nkill x\n```"]) {
      assert.equal(havePremises(text, null), false, text);
      assert.equal(await premisesAtPick(text, false), null);
    }
    assert.ok(havePremises(null, "```text\nx\n```\n```premise\ngoal C\n````"));
  });
});
