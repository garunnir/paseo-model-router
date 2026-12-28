// The rules on the rows of a premise block. The four mistakes they were made for are replayed in `plugin.test.ts`, through the tools.

import assert from "node:assert/strict";
import fs, { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import fsPromises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { addAbortSignal, Readable } from "node:stream";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { testFolder } from "../test-folder.ts";
import { checkPremises, havePremises, LIMITS, premisesAtPick } from "./premises.ts";

const root = testFolder();
const folder = path.join(root, "values");
beforeEach(() => mkdirSync(folder));
afterEach(() => rmSync(folder, { recursive: true, force: true }));
const measured = (unit: string, text: string | unknown[]) => writeFileSync(path.join(folder, `${unit}.values.json`), typeof text === "string" ? text : JSON.stringify({ v: 1, unit, values: text }));

const value = (name: string, of: number, more: object = {}) => ({ name, side: "new", stat: "max", value: of, unit: "m", ...more });
const block = (...rows: string[]) => ["```premise", `values ${folder}`, "scope Assets/Map/**", ...rows, "```"].join("\n");
const RAY = "assume C.ray | max | 225 m ±10% | plan.md:146";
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
        await refuses(null, block(RAY, "try C | partial"), /C\.ray: assumed/);
      }
    }
  });
  it("that is not valid, of today or of another name does not count as measured; the name in no row is shown", async () => {
    measured("u", [value("C.ray", 667, { valid: false }), value("C.ray", 667, { side: "now" }), value("C.width", 1)]);
    const note = await write(null, block(RAY));
    assert.match(note, /Not measured yet: C\.ray/);
    assert.match(note, /in no row: C\.width/);
    assert.equal((await picks(block(RAY))).refusal, undefined);
    for (const verdict of ["kept", "continue", "recommend"]) await refuses(null, block(RAY, `try C | ${verdict}`), /Not measured yet: C\.ray max in m\. Tell the unit/);
    for (const verdict of ["reverted", "partial"]) await passes(null, block(RAY, `try C | ${verdict}`));
  });
});

describe("what is read of the folder a page names", () => {
  const says = async (why: RegExp) => {
    await refuses(null, block(RAY, "try C | partial"), why);
    assert.match(await write(null, block(RAY)), why);
    const { refusal, notes } = await picks(block(RAY));
    assert.equal(refusal, undefined);
    assert.match(notes.join(), why);
  };
  it("a file that cannot be read blocks the verdicts with the reason; a mark at the start of a file is no fault", async () => {
    measured("u", `\uFEFF${JSON.stringify({ v: 1, unit: "u", values: [value("C.ray", 225)] })}`);
    assert.equal(await write(null, block(RAY, "try C | kept")), "");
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
  it("a folder that does not answer is given up, reads nothing after that, and lets no measured number be moved", { timeout: 20_000 }, async () => {
    for (const unit of ["u", "v", "w"]) measured(unit, [value("C.ray", 667)]);
    const alive = setInterval(() => {}, 100);
    let answer = () => {};
    const { opendir } = fsPromises;
    const opened: string[] = [];
    mock.method(fsPromises, "opendir", async (dir: string) => {
      await new Promise<void>((done) => (answer = done));
      const entries = await opendir(dir);
      return (async function* () {
        for await (const entry of entries) (opened.push(entry.name), yield entry);
      })();
    });
    syncBuiltinESMExports();
    try {
      await refuses(block(RAY), block(RAY.replace("225", "667")), /assume C\.ray: changed or removed/);
      answer();
      await new Promise((done) => setTimeout(done, 100));
      assert.ok(opened.length <= 1, String(opened));
    } finally {
      clearInterval(alive);
      mock.restoreAll();
      syncBuiltinESMExports();
    }
    measured("u", "{");
    await refuses(block(RAY), block(RAY.replace("225", "667")), /assume C\.ray: changed or removed/);
    await passes(block(RAY), block(RAY.replace("225", "667")), byUser);
  });
  it("a file that does not answer is given up with the folder, and none is opened after it", { timeout: 20_000 }, async () => {
    for (const unit of ["u", "v", "w"]) measured(unit, [value("C.ray", 667)]);
    const alive = setInterval(() => {}, 100);
    const opened: string[] = [];
    mock.method(fs, "createReadStream", (file: string, { signal }: { signal: AbortSignal }) => (opened.push(path.basename(file)), addAbortSignal(signal, new Readable({ read() {} }))));
    syncBuiltinESMExports();
    try {
      assert.match((await picks(block(RAY))).notes.join(), /was not read within 2 s/);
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
  });
});

describe("the user's rows", () => {
  it("a verdict goes by the values the new page names, not by those of the page before", async () => {
    measured("u", [value("C.ray", 225)]);
    await refuses(block(RAY), block(RAY, "try C | recommend").replace(/^values .*\n/m, ""), /Not measured yet: C\.ray/, byUser);
  });
  const goal = "goal frame | mean | 58.8 -> 46.0 ms | frame.md";
  it("a goal, the values and the scope are added freely and changed or removed only by the user", async () => {
    await passes("```premise\ntry C | partial\n```", block(goal));
    await passes(block(goal), block(goal, "goal second | max | 3 ms"));
    // Written in another way it is the same.
    await passes(block(goal), block("goal frame | mean | 58.80  →  46 ms | other.md").replace("Assets/Map/**", "assets\\map"));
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
    const moves = [[RAY, RAY.replace("225", "700")], [RAY, RAY.replace("max", "p99")], [RAY, RAY.replace("10%", "300%")], [KILL, KILL.replace("> 300", "> 900")]];
    for (const [from, to] of moves) await passes(block(from), block(to));
    measured("u", [value("C.ray", 230)]);
    for (const [from, to] of moves) {
      await refuses(block(from), block(to), /C\.ray: changed or removed/);
      await passes(block(from), block(to), byUser);
    }
    await passes(block(RAY), block(RAY.replace("225 m", "225.0 m").replace("plan.md:146", "other.md")));
  });
  it("they are removed only by the user, measured or not, unless the attempt was closed on the page before", async () => {
    today();
    for (const [row, key] of [[RAY, /assume C\.ray: changed or removed/], [KILL, /kill C\.ray: changed or removed/]] as const) {
      for (const isMeasured of [false, true]) {
        if (isMeasured) measured("u", [value("C.ray", 667)]);
        // The way past "recommend refused: not measured" that a hurried session takes.
        await refuses(block(row), block("try C | recommend"), key);
        await refuses(block(row, "try C | partial"), block("try C | partial"), key);
        await refuses(block(row), block("try C | reverted"), key);
        await passes(block(row), block(), byUser);
        for (const verdict of ["kept", "reverted", "stopped"]) await passes(block(row, `try C | ${verdict}`), block());
        await refuses(block(row, "try D | kept"), block("try D | kept"), key);
      }
      rmSync(path.join(folder, "u.values.json"));
    }
  });
  it("their mark on a verdict is given only by the user, for that verdict, and taken away freely", async () => {
    await refuses(null, block("try C | stopped | user"), /try C: `\| user` was added\. That takes a turn/);
    await passes(null, block("try C | stopped | user"), byUser);
    await passes(block("try C | stopped | user"), block("try C | stopped | user", "try D | partial"));
    await refuses(block("try C | stopped | user"), block("try C | kept | user"), /`\| user` was added/);
    await passes(block("try C | partial | user"), block("try C | partial"));
  });
});

describe("a verdict", () => {
  it("that was there stays when a mismatch comes later; to change it is a new one", async () => {
    measured("u", [value("C.ray", 667)]);
    assert.match(await write(block(RAY, "try C | kept"), block(RAY, "try C | kept")), /measured 667 m/);
    await refuses(block(RAY, "try C | kept"), block(RAY, "try C | partial"), /try C: no verdict "partial"/);
    await passes(block(RAY), block(RAY, "try D | partial"));
  });
  it("to go on is refused past a kill line, unless the user decides it; the picks are not held for that", async () => {
    today();
    const LINE = KILL.replace("300", "700");
    measured("u", [value("C.ray", 700)]);
    await passes(null, block(LINE, "try C | kept"));
    measured("u", [value("C.ray", 701)]);
    for (const verdict of ["kept", "continue", "recommend"]) {
      await refuses(null, block(LINE, `try C | ${verdict}`), /kill line > 700 m max was passed, 701 m max \(u\.values\.json\)\. Write stopped or reverted/);
      await passes(null, block(LINE, `try C | ${verdict} | user`), byUser);
    }
    for (const verdict of ["stopped", "reverted", "partial"]) await passes(null, block(LINE, `try C | ${verdict}`));
    await passes(null, block(LINE, "try D | kept"));
    assert.equal((await picks(block(LINE))).refusal, undefined);
    await refuses(null, block(LINE.replace("> 700", "< 800"), "try C | kept"), /kill line < 800 m/);
  });
  it("is refused when today's value is no longer in the source of the kill line, or not the only one", async () => {
    today();
    await passes(null, block(KILL));
    today(10);
    await passes(block(KILL), block(KILL, "try D | partial"));
    await refuses(block(KILL), block(KILL, "try C | partial"), /kill C\.ray: now 700 m, but t\.values\.json has 10 m/);
    measured("t", [value("C.ray", 700, { side: "now" }), value("C.ray", 10, { side: "now" })]);
    await refuses(null, block(KILL), /t\.values\.json has 700 m, 10 m/);
    measured("t", [value("C.other", 700, { side: "now" })]);
    await refuses(null, block(KILL), /t\.values\.json has no such value/);
    rmSync(path.join(folder, "t.values.json"));
    await refuses(null, block(KILL), /t\.values\.json is not in the `values` folder/);
  });
  it("stopped needs a line that was passed, a cause with its place, or the user", async () => {
    today();
    await refuses(null, block(KILL, "try C | stopped"), /no kill line was passed, no cause names a path and line/);
    await passes(null, block(KILL, "try C | stopped | user"), byUser);
    await passes(null, block(KILL, "try C | stopped", INSIDE));
    measured("u", [value("C.ray", 301)]);
    await passes(null, block(KILL, "try C | stopped"));
  });
});

describe("a review", () => {
  it("is of one cause: another cause calls for another", async () => {
    measured("u", [value("C.ray", 667)]);
    const done = block(RAY, OUTSIDE, "review Assets/Camera/View.cs:87 | x", "try C | recommend");
    await passes(null, done);
    assert.equal((await picks(done)).refusal, undefined);
    const other = done.replace("| Assets/Camera/View.cs:87", "| Assets/Camera/View.cs:12");
    assert.match((await picks(other)).refusal ?? "", /View\.cs:12, is outside the scope/);
    await refuses(done, other.replace("recommend", "kept"), /Review due/);
    await refuses(null, block(RAY, OUTSIDE, "review Assets/Camera/View.cs:87 | me"), /that is yourself/);
  });
  it("is due after two attempts given up in a row, for the picks and not for the verdicts", async () => {
    const two = ["try C | reverted", "try D | reverted"];
    assert.match(await write(block(two[0]), block(...two)), /Review due: C reverted and D reverted, one after the other/);
    assert.match((await picks(block(...two))).refusal ?? "", /`review C\+D \| <its agent ID>`/);
    // In one write or in two.
    await passes(null, block(...two, "try E | kept"));
    await passes(block(...two), block(...two, "try E | kept"));
    for (const rows of [[...two, "review C+D | x"], [...two, "review C+D | x", "try E | reverted"], [two[0], "try X | partial", two[1]]]) assert.equal((await picks(block(...rows))).refusal, undefined);
  });
});

describe("the form of the block", () => {
  it("all that is wrong is told at once, with the form of each row", async () => {
    measured("u", [value("C.ray", 667)]);
    await assert.rejects(write(null, block(RAY, "try C | stopped", "cause C.ray | open:u2", "kill C.y | max | now 1 m | stop > 2 s | u.values.json")), /has 2 problems[^]*kill C\.y: no one unit for both numbers[^]*try C: no verdict "stopped"/);
    const page = ["```premise", "values relative/folder", "technique C", "goal C", "assume ray | max | 3 m", "kill C.x", "try C | done", "review C", "try D | kept", "try D | partial", "```"].join("\n");
    await assert.rejects(write(null, page), ({ message }: Error) => {
      for (const says of [/has 8 problems/, /no full path/, /"technique C" is no row/, /goal C: no statistic, no target number/, /assume ray: no name.*±<n>%/, /kill C\.x: no statistic.*no today's value/, /try C: no verdict/, /review C: no path and line.*no agent ID/, /try D: there twice/]) assert.match(message, says);
      return true;
    });
  });
  it("a number without its unit is refused, never read as another number", async () => {
    today();
    for (const row of ["goal G | max | 10 -> 0.588", "goal G | max | 0.588", "assume C.x | max | 225.0 ±10%", KILL.replace("now 700 m", "now 700.0"), KILL.replace("> 300 m", "> 300.5")]) await refuses(null, block(row), /no unit of/);
    for (const row of ["goal G | max | 10 -> 0.588 ms", "goal G | max | -0.5 m per s", "assume C.x | max | 225.0 m ± 10 %", KILL.replace("now 700 m", "now 700.0 m")]) await passes(null, block(row));
    for (const row of ["goal G | max | ten ms", "goal G | max | x -> 5 ms", "goal G | max |", "assume C.x | max | 5 m", "assume C.x | max | 5 m ±x%", KILL.replace("stop > 300", "stop 300")]) await refuses(null, block(row), /: no /);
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
    await refuses(null, "```premise\n```", /the block is empty.*values.*scope.*goal.*assume.*kill.*cause.*try.*review/);
    await refuses(null, "```premise\nscope a", /not closed/);
    await refuses(null, `${block("try C | partial")}\n\`\`\`premise\ntry C | kept\n\`\`\``, /try C: there twice/);
  });
  it("text without a block is left alone, a block shown inside another fence too", async () => {
    for (const text of ["a `premise` row", "```text\nkill x\n```\n    ```premise", "````md\n```premise\nkill x\n```\n````", "~~~\n```premise\nkill x\n~~~", "~~~~text\n~~~md `example`\n```premise\nkill x\n```\n~~~\n~~~~", "~~~md `example`\n```premise\nkill x\n```\n~~~", "```premises\n```"]) {
      assert.equal(havePremises(text, null), false, text);
      assert.equal(await premisesAtPick(text, false), null);
    }
    assert.ok(havePremises(null, "```text\nx\n```\n```premise\ntry C | kept\n````"));
  });
});
