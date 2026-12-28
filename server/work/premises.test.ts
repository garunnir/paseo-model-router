// The rules on the rows of a premise block. The four mistakes they were made for are replayed in `plugin.test.ts`, through the tools.

import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { testFolder } from "../test-folder.ts";
import { type Asked, checkPremises, premisesAtPick, readValues } from "./premises.ts";

const folder = testFolder();
const file = (unit: string) => path.join(folder, `${unit}.values.json`);
const units = new Set<string>();
const measured = (unit: string, text: string | object[]) => {
  units.add(unit);
  writeFileSync(file(unit), typeof text === "string" ? text : JSON.stringify({ v: 1, unit, values: text }));
};
afterEach(() => {
  for (const unit of units) rmSync(file(unit), { force: true });
  units.clear();
});

const value = (name: string, of: number, more: object = {}) => ({ name, side: "new", stat: "max", value: of, unit: "m", ...more });
const block = (...rows: string[]) => ["```premise", `values ${folder}`, "scope Assets/Map/**", ...rows, "```"].join("\n");
const RAY = "assume C.ray | max | 225 m ±10% | plan.md:146";
const INSIDE = "cause C.ray | Assets/Map/Ray.cs:3";
const asked: Asked = { values: readValues, lineProblem: async () => null, typedByUser: async () => false, reviewer: async () => ({}) };
const byUser: Asked = { ...asked, typedByUser: async () => true };
const write = (before: string | null, after: string, by = asked) => checkPremises(before, after, by);
const passes = async (before: string | null, after: string, by = asked) => void (await write(before, after, by));
const refuses = (before: string | null, after: string, says: RegExp, by = asked) => assert.rejects(write(before, after, by), says);
const picks = async (page: string) => (await premisesAtPick(page, false))!;

describe("a measurement against its row", () => {
  it("fits within the tolerance, and one value outside is enough not to", async () => {
    measured("u", [value("C.ray", 202.5), value("C.ray", 247.5)]);
    assert.equal(await write(null, block(RAY)), "");
    measured("u", [value("C.ray", 225), value("C.ray", 248)]);
    assert.match(await write(null, block(RAY)), /assumed 225 m ±10% max, measured 248 m max \(u\.values\.json\)/);
    measured("u", [value("C.ray", 6)]);
    for (const [of, fits] of [["±1 m", true], ["+-1", true], ["±0.5", false]] as const) assert.equal((await write(null, block(`assume C.ray | max | 5 m ${of}`))) === "", fits);
  });
  it("in another unit or of another statistic it is a mismatch, never converted", async () => {
    for (const other of [{ unit: "km", value: 0.225 }, { stat: "mean" }, { stat: "max@2x3040m" }]) {
      measured("u", [value("C.ray", 225, other)]);
      assert.ok((await picks(block(RAY))).refusal);
      await refuses(null, block(RAY, "try C | stopped | user"), /C\.ray/);
    }
    // Another statistic beside the one asked for says nothing against it.
    measured("u", [value("C.ray", 225), value("C.ray", 90, { stat: "mean" })]);
    assert.equal((await picks(block(RAY))).refusal, undefined);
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
  it("in a file that cannot be read blocks the verdicts with the reason; a mark at the start of a file is no fault", async () => {
    measured("u", `\uFEFF${JSON.stringify({ v: 1, unit: "u", values: [value("C.ray", 225)] })}`);
    assert.equal(await write(null, block(RAY, "try C | kept")), "");
    for (const [text, why] of [["{", /u\.values\.json: .*JSON/], ['{"v":2,"unit":"u","values":[]}', /u\.values\.json: v\W/], ['{"v":1,"unit":"u","values":[{"name":"C.ray"}]}', /u\.values\.json: values\.0\./]] as const) {
      measured("u", text);
      await refuses(null, block(RAY, "try C | partial"), why);
      assert.match(await write(null, block(RAY)), why);
      const { refusal, notes } = await picks(block(RAY));
      assert.equal(refusal, undefined);
      assert.match(notes.join(), why);
    }
  });
});

describe("what a write may do to the rows that were there", () => {
  const KILL = "kill C.ray | max | now 700 m | stop > 300 m | t.values.json";
  const today = () => measured("t", [value("C.ray", 700, { side: "now" })]);
  it("a goal changes or goes only by the user", async () => {
    const goal = "goal frame | mean | 58.8 -> 0.588 ms | frame.md";
    for (const after of [block("goal frame | mean | 58.8 -> 27.5 ms"), block("goal frame | p99 | 58.8 -> 0.588 ms"), block(), "no block"]) {
      await refuses(block(goal), after, /goal frame: the goal was changed\. Only in a turn/);
      await passes(block(goal), after, byUser);
    }
    await passes(block(goal), block("goal frame | mean | 58.8  →  0.588 ms | other.md", "goal second | max | 3 ms"));
  });
  it("an assumption and a kill line change freely until they are measured, then only by the user", async () => {
    today();
    const moves = [[RAY, RAY.replace("225", "700")], [RAY, RAY.replace("max", "p99")], [RAY, RAY.replace("10%", "300%")], [KILL, KILL.replace("> 300", "> 900")]];
    for (const [from, to] of moves) await passes(block(from), block(to));
    measured("u", [value("C.ray", 230)]);
    for (const [from, to] of moves) {
      await refuses(block(from), block(to), /changed after it was measured/);
      await passes(block(from), block(to), byUser);
    }
    await passes(block(RAY), block(RAY.replace("plan.md:146", "other.md")));
    await passes(block(RAY), block());
  });
  it("a row stays while it is unresolved, and so does the way to its measurements", async () => {
    today();
    measured("u", [value("C.ray", 667)]);
    for (const by of [asked, byUser]) {
      for (const after of [block(), "no block"]) await refuses(block(RAY), after, /assume C\.ray: the row was removed while it is unresolved/, by);
      await refuses(block(RAY, "cause C.ray | open:u2"), block(), /assume C\.ray: the row was removed/, by);
      await refuses(block(KILL), block(), /kill C\.ray: the row was removed.*was passed, 667 m/, by);
    }
    await passes(block(RAY, INSIDE), block());
    await passes(block(KILL), block("try C | stopped", KILL));
    await refuses(block(RAY), block(RAY).replace(`values ${folder}`, `values ${folder}-other`), /`values` or `scope` changed/);
    const outside = "cause C.ray | Assets/Camera/View.cs:87";
    await refuses(block(RAY, outside), block(RAY, outside).replace("Map/**", "**"), /`values` or `scope` changed/);
  });
  it("a verdict that was there stays when a mismatch comes later; to change it is a new one", async () => {
    measured("u", [value("C.ray", 667)]);
    assert.match(await write(block(RAY, "try C | kept"), block(RAY, "try C | kept")), /measured 667 m/);
    await refuses(block(RAY, "try C | kept"), block(RAY, "try C | partial"), /try C: no verdict "partial" yet/);
    await passes(block(RAY), block(RAY, "try D | partial"));
  });
});

describe("grounds and reviews", () => {
  it("stopped needs a line that was passed, a cause with its place, or the user", async () => {
    measured("t", [value("C.ray", 46, { side: "now" })]);
    const KILL = "kill C.ray | max | now 46.0 m | stop > 46.0 m | t.values.json";
    await refuses(null, block(KILL, "try C | stopped"), /no kill line was passed, no cause names a file and line/);
    await passes(null, block(KILL, "try C | stopped | user"));
    await passes(null, block(KILL, "try C | stopped", INSIDE));
    measured("u", [value("C.ray", 46)]);
    await refuses(null, block(KILL, "try C | stopped"), /no kill line was passed/);
    measured("u", [value("C.ray", 46.1)]);
    assert.match(await write(null, block(KILL, "try C | stopped")), /kill line > 46 m max was passed, 46\.1 m/);
  });
  it("two attempts given up in a row are written down, then nothing goes on before a review", async () => {
    const two = ["try C | reverted", "try D | stopped | user"];
    const page = block(...two);
    assert.match(await write(block(two[0]), page), /Review due for D: C reverted and D stopped, one after the other/);
    assert.match((await picks(page)).refusal ?? "", /Review due for D/);
    await refuses(page, block(...two, "try E | kept"), /try E: no verdict "kept" yet\. Review due for D/);
    await refuses(page, block(two[0]), /try D: the row was removed/);
    await passes(page, block(...two, "review D | x", "try E | kept"));
    assert.equal((await picks(block(...two, "review D | x"))).refusal, undefined);
    // The count starts anew after the review, and at an attempt that was not given up.
    assert.equal((await picks(block(...two, "review D | x", "try E | reverted"))).refusal, undefined);
    assert.equal((await picks(block(two[0], "try X | partial", two[1]))).refusal, undefined);
  });
  it("a review is held against the values it is about, again when another cause calls for it", async () => {
    measured("u", [value("C.ray", 667), value("C.b", 1)]);
    const outside = "cause C.ray | Assets/Camera/View.cs:87";
    let since: number[] = [];
    const looks: Asked = { ...asked, reviewer: async (_agent, at) => (since.push(at), {}) };
    const first = block(RAY, outside, "review C | x");
    await passes(null, first, looks);
    assert.ok(since[0] > 0);
    await passes(first, `${first}\nMore.`, looks);
    assert.equal(since.length, 1);
    await passes(first, block(RAY, outside, "review C | x", "cause C.b | Assets/Camera/Other.cs:1"), looks);
    assert.equal(since.length, 2);
    const no: Asked = { ...asked, reviewer: async () => ({ problem: "that is yourself" }) };
    await refuses(null, first, /review C: that is yourself/, no);
  });
  it("the scope takes folders, stars and either slash", async () => {
    measured("u", [value("C.ray", 667)]);
    const due = async (scope: string, cause: string) => Boolean((await picks(block(RAY, `cause C.ray | ${cause}:1`).replace("Assets/Map/**", scope))).refusal);
    for (const [scope, cause, isDue] of [
      ["Assets/Map/**", "Assets/Map/a/B.cs", false], ["Assets/Map", "assets\\map\\B.cs", false], ["Assets/*/B.cs", "Assets/Map/B.cs", false], ["**/B.cs", "B.cs", false],
      ["Assets/Map/**", "Assets/Map/../Camera/B.cs", true], ["Assets/Map/*.cs", "Assets/Mapping/B.cs", true], ["Assets/Map X.cs", "Assets/Map2/B.cs", true],
    ] as const) assert.equal(await due(scope, cause), isDue, `${scope} ${cause}`);
  });
});

describe("the form of the block", () => {
  it("all that is wrong is told at once, with the form of each row", async () => {
    const page = ["```premise", "values relative/folder", "technique C", "goal C", "assume ray | max | 3 m", "kill C.x", "try C | done", "review C", "try D | kept", "try D | partial", "```"].join("\n");
    await assert.rejects(write(null, block(RAY, "try C | stopped", "cause C.ray | open:u2", "kill C.y | max | now 1 m | stop > 2 s | u.values.json")), /has 2 problems[^]*kill C\.y: no one unit for both numbers[^]*try C: stopped, but/);
    await assert.rejects(write(null, page), ({ message }: Error) => {
      for (const says of [/has 8 problems/, /not a full path/, /"technique C" is no row/, /goal C: no statistic, no number/, /assume ray: no name.*tolerance/, /kill C\.x: no statistic, no today's value/, /try C: no verdict/, /review C: no agent ID/, /try D: there twice/]) assert.match(message, says);
      return true;
    });
  });
  it("an empty block is answered with every row there is; one that is not closed or is there twice is refused", async () => {
    await assert.rejects(write(null, "```premise\n```"), /the block is empty.*values.*scope.*goal.*assume.*kill.*cause.*try.*review/);
    await refuses(null, "```premise\nscope a", /not closed/);
    await refuses(null, `${block()}\n${block()}`, /second block/);
  });
  it("text without the block asks for nothing", async () => {
    const never = () => assert.fail("asked");
    const nothing: Asked = { values: never, lineProblem: never, typedByUser: never, reviewer: never };
    assert.equal(await write("a `premise` row", "```text\nkill x\n```\n    ```premise", nothing), "");
    assert.equal(await premisesAtPick("```premises\n```", false), null);
  });
});
