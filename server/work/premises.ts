// The premises of a work: the goal, the assumptions and the kill lines it is judged by, as rows of one optional block in its
// page, held against what the measuring units wrote (`<unit>.values.json`). Nothing of a comparison is kept: it is made from
// the files at each call. A verdict on an attempt waits for the cause of a mismatch and for the review a cause calls for;
// what is measured or found may always be written down. The form of a row is told only when one is refused or missing.

import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { isWorking, labeledReadOnly } from "../../shared/session-category.ts";

const VERDICTS = ["kept", "reverted", "partial", "stopped", "continue", "recommend"] as const;
/** Verdicts by which the work goes on with the attempt, so all it assumes has to be measured. */
const GOES_ON: readonly string[] = ["kept", "continue", "recommend"];
/** Verdicts by which it does not. */
const GIVEN_UP: readonly string[] = ["reverted", "stopped"];

const FORM = {
  values: "values <full path of the folder the *.values.json files are in>",
  scope: "scope <paths from the repository's root, as Assets/Map/**, with spaces between>",
  goal: "goal <name> | <statistic> | <today> -> <target> <unit> | <source>",
  assume: "assume <attempt>.<name> | <statistic> | <number> <unit> ±<number>% | <source>",
  kill: "kill <attempt>.<name> | <statistic> | now <number> <unit> | stop > <number> <unit> | <unit>.values.json",
  cause: "cause <attempt>.<name> | <file>:<line>, or open:<the unit that measures it>",
  try: `try <attempt> | <${VERDICTS.join(", ")}>, then | user when the user decided it`,
  review: "review <attempt> | <full ID of the read-only agent>",
} as const;
const QUESTIONS = "Who owns this value? Would removing the dependency be simpler than correcting the value? What other way leads to the goal?";

interface Amount {
  value: number;
  unit: string;
}
type Goal = { kind: "goal"; name: string; stat: string; amount: string };
type Assume = { kind: "assume"; name: string; stat: string; is: Amount; off: number; says: string };
type Kill = { kind: "kill"; name: string; stat: string; now: Amount; op: string; stop: Amount; source: string };
type Cause = { kind: "cause"; name: string; file?: string; line?: number; says: string };
type Try = { kind: "try"; name: string; verdict: string; byUser: boolean };
type Review = { kind: "review"; name: string; agent: string };
type Row = Goal | Assume | Kill | Cause | Try | Review;
type Criterion = Assume | Kill;
const unitOf = (row: Criterion) => (row.kind === "assume" ? row.is : row.stop).unit;

interface Block {
  values: string | null;
  scope: string[];
  /** By kind and name, in the order of the page. */
  rows: Map<string, Row>;
  /** The rows that are there, those that cannot be read included. */
  named: Set<string>;
  problems: string[];
}

const NUMBER = String.raw`-?\d+(?:\.\d+)?`;
const AMOUNT = String.raw`(${NUMBER})\s*([^\s\d|±<>][^\s|±]*)`;
const TARGET = new RegExp(String.raw`^(?:${NUMBER}\s*(?:->|→)\s*)?${AMOUNT}$`);
const ASSUMED = new RegExp(String.raw`^${AMOUNT}\s*(?:±|\+/?-)\s*(\d+(?:\.\d+)?)\s*([^\s|]*)$`);
const NOW = new RegExp(String.raw`^now\s+${AMOUNT}$`);
const STOP = new RegExp(String.raw`^stop\s*(>=|<=|>|<)\s*${AMOUNT}$`);
const PAST: Readonly<Record<string, (value: number, line: number) => boolean>> = {
  ">": (value, line) => value > line,
  ">=": (value, line) => value >= line,
  "<": (value, line) => value < line,
  "<=": (value, line) => value <= line,
};

const amount = (value: string, unit: string): Amount => ({ value: Number(value), unit });
const show = ({ value, unit }: Amount) => `${value} ${unit}`;
const attemptOf = (name: string) => name.split(".", 1)[0];
const keyOf = ({ kind, name }: Pick<Row, "kind" | "name">) => `${kind} ${name}`;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** What a row is judged by: not its source, which may be put right at any time. */
const measureOf = (row: Goal | Criterion) => JSON.stringify({ ...row, source: null, says: null }).replaceAll("→", "->").replace(/\s+/g, "");

/** The row, or the names of the fields it lacks. */
const READ: Readonly<Record<Row["kind"], (name: string, fields: string[]) => Row | string[]>> = {
  goal(name, [stat, target = ""]) {
    const isAmount = TARGET.test(stat ?? "");
    if (stat && !isAmount && TARGET.test(target)) return { kind: "goal", name, stat, amount: target };
    return [...(stat && !isAmount ? [] : ["statistic"]), ...(isAmount || TARGET.test(target) ? [] : ["number with its unit"])];
  },
  assume(name, [stat, assumed = ""]) {
    const [, value, unit, by, of] = ASSUMED.exec(assumed) ?? [];
    const isWhole = value !== undefined && ["", "%", unit].includes(of);
    if (!stat || !isWhole) return [...(stat ? [] : ["statistic"]), ...(isWhole ? [] : ["number with its unit and tolerance"])];
    return { kind: "assume", name, stat, is: amount(value, unit), off: of === "%" ? Math.abs((Number(value) * Number(by)) / 100) : Number(by), says: assumed };
  },
  kill(name, fields) {
    const find = (shape: RegExp) => fields.map((field) => shape.exec(field)).find(Boolean);
    const now = find(NOW);
    const stop = find(STOP);
    const source = fields.find((field) => field.endsWith(".values.json"));
    const stat = fields.find((field) => field !== source && !/^(now|stop)\b/.test(field));
    if (stat && now && stop && source && now[2] === stop[3]) return { kind: "kill", name, stat, now: amount(now[1], now[2]), op: stop[1], stop: amount(stop[2], stop[3]), source };
    return [
      ...(stat ? [] : ["statistic"]),
      ...(now ? [] : ["today's value"]),
      ...(stop ? [] : ["line to stop at with its unit"]),
      ...(now && stop && now[2] !== stop[3] ? ["one unit for both numbers"] : []),
      ...(source ? [] : ["source, a *.values.json file"]),
    ];
  },
  cause(name, [says = ""]) {
    if (/^open:\S+$/.test(says)) return { kind: "cause", name, says };
    const [, file, line] = /^(.+):(\d+)$/.exec(says) ?? [];
    return file ? { kind: "cause", name, file: path.posix.normalize(file.replaceAll("\\", "/")), line: Number(line), says } : ["file and line"];
  },
  try: (name, [verdict = "", ...rest]) => ((VERDICTS as readonly string[]).includes(verdict) ? { kind: "try", name, verdict, byUser: rest.includes("user") } : ["verdict"]),
  review: (name, [agent = ""]) => (/^\S+$/.test(agent) ? { kind: "review", name, agent } : ["agent ID"]),
};
/** The name of an attempt has no dot, that of a value starts with its attempt: a kill line can close that one alone, never the goal. */
const NAME: Readonly<Record<Row["kind"], RegExp>> = { goal: /^\S+$/, assume: /^[^\s.]+\.\S+$/, kill: /^[^\s.]+\.\S+$/, cause: /^[^\s.]+\.\S+$/, try: /^[^\s.]+$/, review: /^[^\s.]+$/ };

const OPENS = /^ {0,3}`{3,}\s*premise\s*$/;
const CLOSES = /^ {0,3}`{3,}\s*$/;

/** Null = the page has no block. */
export function readBlock(page: string | null): Block | null {
  const lines = (page ?? "").split(/\r?\n/);
  const start = lines.findIndex((line) => OPENS.test(line));
  if (start < 0) return null;
  const block: Block = { values: null, scope: [], rows: new Map(), named: new Set(), problems: [] };
  const length = lines.slice(start + 1).findIndex((line) => CLOSES.test(line));
  const inside = lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).map((line) => line.trim()).filter(Boolean);
  if (length < 0) block.problems.push("the block is not closed with ```");
  else if (lines.slice(start + 1 + length).some((line) => OPENS.test(line))) block.problems.push("there is a second block: put all rows in one");
  if (inside.length === 0) block.problems.push(`the block is empty. Its rows: ${Object.values(FORM).map((form) => `\`${form}\``).join(" · ")}`);
  for (const line of inside) {
    const [, kind, rest] = /^(\S+)\s*(.*)$/.exec(line) ?? [];
    if (kind === "values") {
      if (block.values !== null) block.problems.push("`values` is there twice");
      block.values = rest;
      if (!path.isAbsolute(rest)) block.problems.push(`values: not a full path. Form: \`${FORM.values}\``);
    } else if (kind === "scope") {
      block.scope.push(...rest.split(/\s+/).filter(Boolean));
    } else if (Object.hasOwn(READ, kind)) {
      const of = kind as Row["kind"];
      const [name, ...fields] = rest.split("|").map((field) => field.trim());
      const key = keyOf({ kind: of, name });
      const row = READ[of](name, fields.filter(Boolean));
      const lacks = [...(NAME[of].test(name) ? [] : ["name as in the form"]), ...(Array.isArray(row) ? row : [])];
      if (block.named.has(key)) block.problems.push(`${key}: there twice`);
      else if (lacks.length > 0 || Array.isArray(row)) block.problems.push(`${key}: no ${lacks.join(", no ")}. Form: \`${FORM[of]}\``);
      else block.rows.set(key, row);
      block.named.add(key);
    } else {
      block.problems.push(`"${line.slice(0, 60)}" is no row. Rows start with ${Object.keys(FORM).join(", ")}`);
    }
  }
  return block;
}

const ValuesSchema = z.object({
  v: z.literal(1),
  unit: z.string(),
  values: z.array(z.object({
    name: z.string(),
    side: z.enum(["now", "new"]),
    stat: z.string(),
    value: z.number(),
    unit: z.string(),
    valid: z.boolean().default(true),
  })),
});
interface Measured extends Amount {
  name: string;
  side: "now" | "new";
  stat: string;
  file: string;
  /** When the file was last written. */
  at: number;
}
export interface Values {
  /** Without those marked as not valid, which count as not measured. */
  measured: Measured[];
  /** Why files could not be read, each with its name. */
  broken: string[];
}

/** Never throws: what cannot be read is in the answer. A folder that is not there yet has no values. */
export async function readValues(folder: string | null): Promise<Values> {
  const values: Values = { measured: [], broken: [] };
  if (folder === null || !path.isAbsolute(folder)) return values;
  const because = (err: unknown) => (err instanceof z.ZodError ? err.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)[0] : err instanceof Error ? err.message : String(err)).slice(0, 200);
  const names = await readdir(folder).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") values.broken.push(because(err));
    return [];
  });
  for (const file of names.filter((name) => name.endsWith(".values.json")).sort()) {
    try {
      const at = (await stat(path.join(folder, file))).mtimeMs;
      // PowerShell puts a mark in front of the text.
      const read = ValuesSchema.parse(JSON.parse((await readFile(path.join(folder, file), "utf8")).replace(/^\uFEFF/, "")));
      values.measured.push(...read.values.filter(({ valid }) => valid).map(({ valid: _, ...value }) => ({ ...value, file, at })));
    } catch (err) {
      values.broken.push(`${file}: ${because(err)}`);
    }
  }
  return values;
}

/** Folders count with all below them. */
function isInside(file: string, pattern: string): boolean {
  const source = pattern.replaceAll("\\", "/").replace(/\/+$/, "").replace(/\*{2,}/g, "**").replace(/(\*\*\/)+/g, "**/")
    .replace(/\*\*\/|\*\*|\*|[.+?^${}()|[\]\\]/g, (part) => ({ "**/": "(?:.*/)?", "**": ".*", "*": "[^/]*" })[part] ?? `\\${part}`);
  return new RegExp(`^${source}(?:/.*)?$`, "i").test(file);
}

interface Due {
  attempt: string;
  why: string;
  /** The rows it rests on. */
  rows: string[];
  /** The values it is about. */
  names: string[];
}
interface Survey {
  /** Rows a measurement does not fit, with what it says. */
  off: { row: Criterion; says: string }[];
  /** Kill lines that were passed. */
  crossed: { row: Criterion; says: string }[];
  unmeasured: Criterion[];
  /** Reviews that are needed, done or not. */
  due: Due[];
  /** Names that were measured and are in no row. */
  unlisted: string[];
}

function survey({ rows, scope }: Block, { measured }: Values): Survey {
  const all = [...rows.values()];
  const found: Survey = { off: [], crossed: [], unmeasured: [], due: [], unlisted: [] };
  for (const row of all) {
    if (row.kind !== "assume" && row.kind !== "kill") continue;
    const its = measured.filter(({ side, name }) => side === "new" && name === row.name);
    const told = (which: Measured[]) => [...new Set(which.map((value) => `${show(value)} ${value.stat} (${value.file})`))].slice(0, 5).join(", ");
    const unit = unitOf(row);
    const of = its.filter(({ stat }) => stat === row.stat);
    // Never converted: another unit or another statistic is another question.
    const misfits = of.length === 0 ? its : of.filter((value) => value.unit !== unit || (row.kind === "assume" && Math.abs(value.value - row.is.value) > row.off * (1 + 1e-9)));
    const past = row.kind === "kill" ? of.filter((value) => value.unit === unit && PAST[row.op](value.value, row.stop.value)) : [];
    const line = row.kind === "assume" ? `assumed ${row.says} ${row.stat}` : `kill line ${row.op} ${show(row.stop)} ${row.stat}`;
    if (its.length === 0) found.unmeasured.push(row);
    if (misfits.length > 0) found.off.push({ row, says: `${row.name}: ${line}, measured ${told(misfits)}` });
    if (past.length > 0) found.crossed.push({ row, says: `${row.name}: ${line} was passed, ${told(past)}` });
  }
  for (const row of all) {
    if (row.kind !== "cause" || row.file === undefined || scope.length === 0 || scope.some((pattern) => isInside(row.file!, pattern))) continue;
    found.due.push({ attempt: attemptOf(row.name), why: `the cause of ${row.name}, ${row.says}, is outside the scope`, rows: [keyOf(row)], names: [row.name] });
  }
  let lost: Try[] = [];
  for (const row of all) {
    if (row.kind !== "try") continue;
    lost = GIVEN_UP.includes(row.verdict) ? [...lost, row] : [];
    if (lost.length < 2) continue;
    const names = measured.map(({ name }) => name).filter((name) => attemptOf(name) === row.name);
    found.due.push({ attempt: row.name, why: `${lost.map(({ name, verdict }) => `${name} ${verdict}`).join(" and ")}, one after the other`, rows: lost.map(keyOf), names });
    lost = [];
  }
  const listed = new Set(all.map(({ name }) => name));
  found.unlisted = [...new Set(measured.map(({ name }) => name))].filter((name) => !listed.has(name));
  return found;
}

const causeOf = ({ rows }: Block, { name }: Criterion) => rows.get(`cause ${name}`) as Cause | undefined;
const reviewOf = ({ rows }: Block, { attempt }: Due) => rows.get(`review ${attempt}`) as Review | undefined;
const isSolved = (block: Block, row: Criterion) => causeOf(block, row)?.file !== undefined;
const list = (names: string[]) => `${names.slice(0, 12).join(", ")}${names.length > 12 ? ` and ${names.length - 12} more` : ""}`;

const askReview = ({ attempt, why }: Due) => `Review due for ${attempt}: ${why}. Hand it to a readOnly pick and ask: ${QUESTIONS} Then add \`review ${attempt} | <its full agent ID>\``;
const askCause = ({ row, says }: Survey["off"][number]) => `${says}. Add \`cause ${row.name} | <file>:<line>\`, or \`open:<unit>\` for the line while a unit measures it`;
function askValues(folder: string | null, rows: Criterion[]): string {
  const example = { v: 1, unit: "<unit>", values: [{ name: rows[0].name, side: "new", stat: rows[0].stat, value: 0, unit: unitOf(rows[0]), from: "<log>", valid: true }] };
  return `Not measured yet: ${list(rows.map((row) => `${row.name} ${row.stat} in ${unitOf(row)}`))}. Tell the unit that measures to write ${folder ?? "<folder of a values row>"}/<unit>.values.json: ${JSON.stringify(example)}, side "now" for today's value`;
}

/** What the checks ask outside the page. */
export interface Asked {
  values: (folder: string | null) => Promise<Values>;
  /** What is wrong with a cause's file and line; null = both are there. */
  lineProblem: (file: string, line: number) => Promise<string | null>;
  /** Whether the user typed what this turn answers. */
  typedByUser: () => Promise<boolean>;
  /** The agent as a reviewer of values written until then: what disqualifies it, or what the caller should know of it. */
  reviewer: (agent: string, measuredAt: number) => Promise<{ problem?: string; remark?: string }>;
}

/** Held against the page it replaces. Answers what the writer is to know, "" for nothing; throws with all that is refused. */
export async function checkPremises(beforePage: string | null, page: string, asked: Asked): Promise<string> {
  const written = readBlock(page);
  const before = readBlock(beforePage);
  if (!written && !before) return "";
  const after = written ?? { values: null, scope: [], rows: new Map<string, Row>(), named: new Set<string>(), problems: [] };
  const refused = [...after.problems];
  const values = await asked.values(after.values);
  const now = survey(after, values);
  const isChanged = (row: Row) => !same(before?.rows.get(keyOf(row)), row);

  let oldDues: Due[] = [];
  let openDues: Due[] = [];
  if (before) {
    const old = before.values === after.values ? values : await asked.values(before.values);
    const was = survey(before, old);
    oldDues = was.due;
    openDues = oldDues.filter((due) => !reviewOf(after, due));
    // By the page as it was: what a write changes is no proof that it was free to.
    const unsolved = was.off.filter(({ row }) => !isSolved(before, row));
    const unanswered = was.crossed.filter(({ row }) => !GIVEN_UP.includes((after.rows.get(`try ${attemptOf(row.name)}`) as Try | undefined)?.verdict ?? ""));
    const keep = new Map([...unsolved, ...unanswered].map(({ row, says }) => [keyOf(row), says]));
    for (const due of openDues) for (const key of due.rows) keep.set(key, `a review is due for ${due.attempt}`);
    for (const [key, says] of keep) if (!after.named.has(key)) refused.push(`${key}: the row was removed while it is unresolved (${says})`);

    const users: string[] = [];
    for (const [key, row] of before.rows) {
      const next = after.rows.get(key);
      if (row.kind === "goal" && (next ? measureOf(next as Goal) !== measureOf(row) : !after.named.has(key))) users.push(`${key}: the goal was changed`);
      const isMeasured = () => old.measured.some(({ side, name }) => side === "new" && name === row.name);
      if ((row.kind === "assume" || row.kind === "kill") && next && measureOf(next as Criterion) !== measureOf(row) && isMeasured()) users.push(`${key}: changed after it was measured`);
    }
    if (written && keep.size > 0 && (before.values !== after.values || !same(before.scope, after.scope))) users.push("`values` or `scope` changed while rows are unresolved");
    if (users.length > 0 && !(await asked.typedByUser())) refused.push(...users.map((what) => `${what}. Only in a turn that the user's own message started`));
  }

  const remarks: string[] = [];
  for (const row of after.rows.values()) {
    const refuse = (what: string) => void refused.push(`${keyOf(row)}: ${what}`);
    if (row.kind === "review") {
      const dues = now.due.filter(({ attempt }) => attempt === row.name);
      const names = dues.flatMap((due) => due.names);
      if (!isChanged(row) && dues.every((due) => oldDues.some((old) => same(old.rows, due.rows)))) continue;
      const { problem, remark } = await asked.reviewer(row.agent, Math.max(0, ...values.measured.filter(({ name }) => names.includes(name)).map(({ at }) => at)));
      if (problem) refuse(problem);
      if (remark) remarks.push(remark);
    }
    if (!isChanged(row)) continue;
    if (row.kind === "kill") {
      const its = values.measured.filter((value) => value.side === "now" && value.file === row.source && value.name === row.name && value.stat === row.stat);
      const there = its.length > 0 ? `has ${list(its.map(show))}` : (values.broken.find((why) => why.startsWith(`${row.source}: `)) ?? `has no value of that name and statistic with side "now"`);
      if (!its.some(({ value, unit }) => value === row.now.value && unit === row.now.unit)) refuse(`today's value is ${show(row.now)} here, and ${row.source} in the \`values\` folder ${there}`);
    }
    if (row.kind === "cause" && row.file !== undefined) {
      const problem = await asked.lineProblem(row.file, row.line!);
      if (problem) refuse(problem);
    }
    if (row.kind !== "try") continue;
    const ofIt = ({ name }: { name: string }) => attemptOf(name) === row.name;
    const verdict = `no verdict "${row.verdict}" yet`;
    if (values.broken.length > 0) refuse(`${verdict}, as values cannot be read: ${values.broken.join("; ")}`);
    const open = now.off.filter(({ row: of }) => ofIt(of) && !isSolved(after, of));
    for (const off of open) refuse(`${verdict}. ${askCause(off)}`);
    // Two attempts given up in a row call for a review once that is written down, not before.
    const dues = [...now.due.filter((due) => due.attempt === row.name && due.rows[0].startsWith("cause ")), ...openDues.filter((due) => due.rows[0].startsWith("try "))];
    for (const due of dues) if (!reviewOf(after, due)) refuse(`${verdict}. ${askReview(due)}`);
    const unmeasured = now.unmeasured.filter((of) => of.kind === "assume" && ofIt(of));
    if (GOES_ON.includes(row.verdict) && unmeasured.length > 0) refuse(`${verdict}. ${askValues(after.values, unmeasured)}`);
    const hasGround = row.byUser || now.crossed.some((of) => ofIt(of.row)) || [...after.rows.values()].some((of) => of.kind === "cause" && of.file !== undefined && ofIt(of));
    // The cause of a mismatch is a ground too, and unread values may hold one.
    if (row.verdict === "stopped" && !hasGround && open.length === 0 && values.broken.length === 0) refuse("stopped, but no kill line was passed, no cause names a file and line, and it is not marked `| user`");
  }
  if (refused.length > 0) throw new Error(`nothing was written, the premise block has ${refused.length} problem${refused.length > 1 ? "s" : ""}:\n- ${refused.join("\n- ")}`);
  if (!written) return "";

  const notes = [
    ...now.off.filter(({ row }) => !isSolved(after, row)).map((off) => (causeOf(after, off.row) ? `${off.says}. Cause still open: no verdict on ${attemptOf(off.row.name)}` : `${askCause(off)}. Until then: no verdict on ${attemptOf(off.row.name)}, no dev pick that builds`)),
    ...now.crossed.map(({ says }) => says),
    ...now.due.filter((due) => !reviewOf(after, due)).map((due) => `${askReview(due)}. Until then: no dev pick that builds`),
    ...values.broken.map((why) => `Values not read, so no verdict passes: ${why}`),
    ...(now.unmeasured.length > 0 ? [`Not measured yet: ${list(now.unmeasured.map(({ name }) => name))}`] : []),
    ...(now.unlisted.length > 0 ? [`Measured, but in no row: ${list(now.unlisted)}`] : []),
    ...(after.scope.length === 0 && [...after.rows.values()].some((row) => row.kind === "cause" && row.file !== undefined) ? ["No `scope` row, so no cause can call for a review"] : []),
    ...remarks,
  ];
  return notes.length > 0 ? `\nPremise block:\n- ${notes.join("\n- ")}` : "";
}

/** What the block of a page means for a `dev` pick: why none that builds is made, and what goes with one that is. Null = no block. */
export async function premisesAtPick(page: string, readsOnly: boolean): Promise<{ refusal?: string; notes: string[] } | null> {
  const block = readBlock(page);
  if (!block) return null;
  const values = await readValues(block.values);
  const failures = [...block.problems, ...values.broken];
  // Whoever hands out work must not be stopped by a gate that does not work.
  if (failures.length > 0) return { notes: [`The premise block was not checked: ${failures.join("; ")}`] };
  const { off, due, unmeasured } = survey(block, values);
  const reviews = due.filter((each) => !reviewOf(block, each)).map(askReview);
  const holds = [...off.filter(({ row }) => !causeOf(block, row)).map(askCause), ...reviews];
  if (holds.length > 0 && !readsOnly) {
    return { refusal: `Nobody was picked: the premise block of your work page is unresolved, so no dev pick that builds. Read-only and orche picks pass.\n- ${holds.join("\n- ")}`, notes: [] };
  }
  return { notes: [...reviews, ...(unmeasured.length > 0 ? [askValues(block.values, unmeasured)] : [])] };
}

/** `file` = as a cause names it, from the root of the checkout. */
export async function lineProblem(cwd: string, file: string, line: number): Promise<string | null> {
  try {
    const lines = (await readFile(path.resolve(cwd, file), "utf8")).split("\n").length;
    return line >= 1 && line <= lines ? null : `${file}:${line} is not there: the file has ${lines} lines`;
  } catch (err) {
    return `${file} cannot be read from ${cwd} (${(err as NodeJS.ErrnoException).code ?? "error"})`;
  }
}

/** What disqualifies an agent from the review of values written until `measuredAt`; null = nothing. */
export function reviewerProblem(agent: { status: string; createdAt: string; labels?: Record<string, string> } | undefined, measuredAt: number): string | null {
  if (!agent) return "no agent with that ID could be read";
  if (!labeledReadOnly(agent)) return "that agent is not labeled read-only: take the labels of a readOnly pick";
  if (!(Date.parse(agent.createdAt) > measuredAt)) return "that agent was created before the values it is to review were written";
  return isWorking(agent) ? "that agent is still at work" : null;
}
