// The premises of a work: its goal, assumptions and kill lines, as rows of one optional block in its page, held against what the
// measuring units wrote (`<unit>.values.json`). What it holds is the act, a `dev` pick that builds; of what is written it
// refuses only what cannot be compared, and what is the user's to change, which the end of a page with such rows is too.
// Nothing of a comparison is kept: it is made from the files at each write and each pick. The block helps an orchestrator that
// wants to keep to it; whoever does not leaves it out, so nothing here guards against that. The form of a row is told only when
// one is refused or missing.

import { createReadStream } from "node:fs";
import { lstat, opendir } from "node:fs/promises";
import path from "node:path";
import { buffer } from "node:stream/consumers";
import { z } from "zod";

/** The gate runs in the process that serves every chat, on a folder that a page names. */
export const LIMITS = { entries: 2_000, files: 50, fileBytes: 65_536, rows: 500, waitMs: 2_000 } as const;

const FORM = {
  values: "values <full path of a local folder>",
  scope: "scope <folders from the repository's root, spaces between>",
  goal: "goal <name> | <statistic> | <today> -> <target> <unit>",
  assume: "assume <name> | <statistic> | <number> <unit> ±<n>%",
  kill: "kill <name> | <statistic> | now <number> <unit> | stop > <number> <unit> | <unit>.values.json",
  cause: "cause <name of its row> | <path>:<line>, or open:<unit that measures it>",
  review: "review <path>:<line> | <agent ID>",
} as const;
const QUESTIONS = "Who owns this value? Would removing the dependency be simpler than correcting the value? What other way leads to the goal?";
const USERS = "That takes a turn started by a message the user typed; an answer in a dialog is none";
const HELD = ". Until then: no dev pick that builds";

type Amount = { value: number; unit: string };
type Goal = { kind: "goal"; name: string; stat: string; today: number | null; limit: Amount };
type Assume = { kind: "assume"; name: string; stat: string; limit: Amount; percent: number };
type Kill = { kind: "kill"; name: string; stat: string; now: Amount; op: string; limit: Amount; source: string };
/** `at` = path and line; null while a unit still measures the cause. */
type Cause = { kind: "cause"; name: string; at: string | null };
/** Named by what was reviewed, so a cause that changes is not reviewed yet. */
type Review = { kind: "review"; name: string; agent: string };
type Row = Goal | Assume | Kill | Cause | Review;
type Criterion = Assume | Kill;

/** What was thrown, in words. Never throws itself: what is thrown need not be an error, nor its message a text, and a refusal must not get lost over its reason. */
function reasonOf(err: unknown): string {
  try {
    return String(err instanceof Error ? err.message : err);
  } catch {
    return "no reason given";
  }
}
const slashed = (file: string) => file.replaceAll("\\", "/").replace(/^(\.\/)+/, "");
const keyOf = ({ kind, name }: { kind: string; name: string }) => `${kind} ${name}`;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const show = ({ value, unit }: Amount) => `${value} ${unit}`;
const list = (texts: string[]) => `${texts.slice(0, 12).join(", ")}${texts.length > 12 ? ` and ${texts.length - 12} more` : ""}`;

/** Not finite for a text that is no number, an empty one included. */
const numberOf = (text: string) => (text.trim() === "" ? NaN : Number(text));
/** The first word is the number, all after it the unit. */
function amountOf(text: string): Amount {
  const [number, ...unit] = text.trim().split(/\s+/);
  return { value: numberOf(number), unit: unit.join(" ") };
}
const lacksOf = (what: string, { value, unit }: Amount) => (!Number.isFinite(value) ? [what] : unit === "" ? [`unit of ${what}`] : []);

const hasLine = (place: string) => /.:\d+$/.test(place);

/** Reads the fields of a row by their places, those after the last one it knows are free. Puts what the row lacks in `lacks`. */
const READ: Readonly<Record<Row["kind"], (name: string, fields: string[], lacks: string[]) => Row>> = {
  goal(name, [stat, amounts = ""], lacks) {
    const [target, today, ...more] = amounts.split(/->|→/).reverse();
    const limit = amountOf(target);
    if (!stat) lacks.push("statistic");
    lacks.push(...lacksOf("target number", limit));
    if (more.length > 0 || (today !== undefined && !Number.isFinite(numberOf(today)))) lacks.push("single number before the arrow");
    return { kind: "goal", name, stat, today: today === undefined ? null : numberOf(today), limit };
  },
  assume(name, [stat, assumed = ""], lacks) {
    const [amount, tolerance = "", ...more] = assumed.split("±");
    const limit = amountOf(amount);
    const percent = tolerance.endsWith("%") ? numberOf(tolerance.slice(0, -1)) : NaN;
    if (!stat) lacks.push("statistic");
    lacks.push(...lacksOf("assumed number", limit));
    if (more.length > 0 || !Number.isFinite(percent) || percent < 0) lacks.push("tolerance as ±<n>%");
    return { kind: "assume", name, stat, limit, percent };
  },
  kill(name, [stat, today = "", line = "", source = ""], lacks) {
    const now = amountOf(today.startsWith("now ") ? today.slice(4) : "");
    const beyond = line.startsWith("stop") ? line.slice(4).trim() : "";
    const limit = amountOf(beyond.slice(1));
    if (!stat) lacks.push("statistic");
    lacks.push(...lacksOf("today's value", now), ...lacksOf("number to stop at", limit));
    if (beyond && !"<>".includes(beyond[0])) lacks.push("< or > after stop");
    if (now.unit && limit.unit && now.unit !== limit.unit) lacks.push("one unit for both numbers");
    if (!source.endsWith(".values.json")) lacks.push("source");
    return { kind: "kill", name, stat, now, op: beyond[0], limit, source };
  },
  cause(name, [place = ""], lacks) {
    const isOpen = place.startsWith("open:") && place.length > 5;
    if (!isOpen && !hasLine(place)) lacks.push("path and line");
    return { kind: "cause", name, at: isOpen ? null : slashed(place) };
  },
  review(name, [agent = ""], lacks) {
    if (!hasLine(name)) lacks.push("path and line");
    if (!agent) lacks.push("agent ID");
    return { kind: "review", name: slashed(name), agent };
  },
};

/** `named` = the rows by kind and name, in the order of the page; null = one that cannot be read. Of a row that is there twice the first that can be read counts. */
type Block = { values: string | null; scope: string[]; named: Map<string, Row | null>; problems: string[] };
const rowsOf = ({ named }: Block): Row[] => [...named.values()].filter((row) => row !== null);

/** The lines of the block, null when the page has none. Those of several count as one; a fence shown inside another one is text. */
function blockLines(page: string | null): { lines: string[]; isClosed: boolean } | null {
  let lines: string[] | null = null;
  let fence: string | null = null;
  let isBlock = false;
  for (const line of (page ?? "").split(/\r?\n/)) {
    // What follows the marks may hold a backtick only after tildes.
    const mark = /^ {0,3}(`{3,}(?![^]*`)|~{3,})/.exec(line)?.[1];
    if (fence === null && mark) {
      fence = mark;
      isBlock = line === "```premise";
      if (isBlock) lines ??= [];
    } else if (fence !== null && mark?.startsWith(fence) && line.trim() === mark) {
      fence = null;
      isBlock = false;
    } else if (isBlock) lines?.push(line.trim());
  }
  return lines && { lines: lines.filter(Boolean), isClosed: !isBlock };
}

/** Whether either page has a block. For any other two there is nothing to check. */
export const havePremises = (...pages: (string | null)[]) => pages.some((page) => blockLines(page) !== null);

function readBlock(page: string | null): Block {
  const block: Block = { values: null, scope: [], named: new Map(), problems: [] };
  const found = blockLines(page);
  if (!found) return block;
  if (!found.isClosed) block.problems.push("the block is not closed with ```");
  if (found.lines.length === 0) block.problems.push(`the block is empty. Its rows: ${Object.values(FORM).map((form) => `\`${form}\``).join(" · ")}`);
  for (const line of found.lines) {
    const kind = line.split(/\s/, 1)[0];
    const rest = line.slice(kind.length).trim();
    if (kind === "values") {
      const isFull = /^[a-z]:[\\/]/i.test(rest);
      if (!isFull || block.values !== null) block.problems.push(`values: ${isFull ? "there twice" : "no full path of a local folder"}. Form: \`${FORM.values}\``);
      else block.values = path.normalize(rest);
    } else if (kind === "scope") {
      const folders = rest.split(/\s+/).filter(Boolean).map((folder) => slashed(folder).replace(/\/+(\*\*)?$/, "").toLowerCase());
      if (folders.length === 0) block.problems.push(`scope: no folder. Form: \`${FORM.scope}\``);
      if (folders.some((folder) => /[*?]/.test(folder))) block.problems.push(`scope: a star is only for the end, as in Assets/Map/**. Form: \`${FORM.scope}\``);
      block.scope = [...new Set([...block.scope, ...folders])].sort();
    } else if (Object.hasOwn(READ, kind)) {
      const [name, ...fields] = rest.split("|").map((field) => field.trim());
      const lacks = kind !== "review" && !/^\S+$/.test(name) ? ["name in one word"] : [];
      const row = READ[kind as Row["kind"]](name, fields, lacks);
      if (block.named.has(keyOf(row))) block.problems.push(`${keyOf(row)}: there twice`);
      else if (lacks.length > 0) block.problems.push(`${keyOf(row)}: no ${lacks.join(", no ")}. Form: \`${FORM[row.kind]}\``);
      block.named.set(keyOf(row), block.named.get(keyOf(row)) ?? (lacks.length > 0 ? null : row));
    } else block.problems.push(`"${line.slice(0, 60)}" is no row. Rows start with ${Object.keys(FORM).join(", ")}`);
  }
  return block;
}

const ValuesSchema = z.object({
  v: z.literal(1),
  unit: z.string(),
  values: z.array(z.object({ name: z.string(), side: z.enum(["now", "new"]), stat: z.string(), value: z.number(), unit: z.string(), valid: z.boolean().default(true) })),
});
type Measured = z.infer<typeof ValuesSchema>["values"][number] & { file: string };
/** Without values marked as not valid, which count as not measured. `broken` = why something could not be read, with its name. */
type Values = { files: string[]; measured: Measured[]; broken: string[] };
const noValues = (...broken: string[]): Values => ({ files: [], measured: [], broken });

/** What the work answers. Throws when that takes too long, `what` being what was not done; the signal then tells the work to stop. */
export async function inTime<T>(what: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const tooLate = new Promise<never>((_, fail) => (timer = setTimeout(() => (stop.abort(), fail(new Error(`${what} within ${LIMITS.waitMs / 1000} s`))), LIMITS.waitMs)));
  return Promise.race([work(stop.signal), tooLate]).finally(() => clearTimeout(timer));
}

async function readFolder(folder: string, signal: AbortSignal): Promise<Values> {
  const values = noValues();
  const because = (err: unknown) => (err instanceof z.ZodError ? `${err.issues[0].path.join(".")}: ${err.issues[0].message}` : reasonOf(err)).slice(0, 200);
  let entries = 0;
  let rows = 0;
  try {
    const found = await lstat(folder);
    if (signal.aborted) return values;
    if (!found.isDirectory()) throw new Error(`${folder} is no folder`);
    for await (const entry of await opendir(folder)) {
      if (signal.aborted) return values;
      if (++entries > LIMITS.entries) throw new Error(`more than ${LIMITS.entries} entries in the folder`);
      if (!entry.name.endsWith(".values.json")) continue;
      if (!entry.isFile()) throw new Error(`${entry.name} is no regular file`);
      if (values.files.push(entry.name) > LIMITS.files) throw new Error(`more than ${LIMITS.files} values files`);
    }
  } catch (err) {
    // A folder that is not there yet has no values.
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? noValues() : noValues(because(err));
  }
  for (const file of values.files.sort()) {
    if (signal.aborted) return values;
    try {
      // `end` is read too: one byte more than allowed tells a longer file.
      const bytes = await buffer(createReadStream(path.join(folder, file), { end: LIMITS.fileBytes, signal }));
      if (bytes.length > LIMITS.fileBytes) throw new Error(`more than ${LIMITS.fileBytes} bytes`);
      // PowerShell puts a mark in front of the text.
      const text = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
      // Counted as they are in the file, before anything is made of them.
      rows += Array.isArray(text?.values) ? text.values.length : 0;
      if (rows > LIMITS.rows) return noValues(`more than ${LIMITS.rows} rows in all files`);
      values.measured.push(...ValuesSchema.parse(text).values.filter(({ valid }) => valid).map((value) => ({ ...value, file })));
    } catch (err) {
      values.broken.push(`${file}: ${because(err)}`);
    }
  }
  return values;
}

/** What cannot be read is in the answer, a folder that is late as well: that says nothing of what is in it. */
const readValues = async (folder: string | null): Promise<Values> =>
  folder === null ? noValues() : inTime(`${folder} was not read`, (signal) => readFolder(folder, signal)).catch((err) => noValues(reasonOf(err)));

/** A path out of the repository, or one that goes up on its way, is in no scope. */
function isInScope(at: string, scope: string[]): boolean {
  const file = at.replace(/:\d+$/, "").toLowerCase();
  if (file.startsWith("/") || file.includes(":") || file.split("/").includes("..")) return false;
  return scope.some((folder) => file === folder || file.startsWith(`${folder}/`));
}

/** What the rows and the measurements say of each other, in words for whoever has to act on it. */
function survey(block: Block, { measured }: Values) {
  /** Rows that a measurement does not fit and that no cause explains. */
  const off: string[] = [];
  /** Kill lines that a measurement passed. No other row undoes that, nor a value in another file. */
  const crossed: string[] = [];
  const unmeasured: Criterion[] = [];
  /** Causes outside the scope that nobody reviewed. */
  const due: string[] = [];
  for (const row of rowsOf(block)) {
    if (row.kind === "assume" || row.kind === "kill") {
      const { value: line, unit } = row.limit;
      const its = measured.filter(({ side, name }) => side === "new" && name === row.name);
      // Never converted: another unit or another statistic is another question.
      const fits = (of: Measured) => of.stat === row.stat && of.unit === unit;
      const misfits = its.filter((of) => !fits(of) || (row.kind === "assume" && Math.abs(of.value - line) > Math.abs(line) * (row.percent / 100) * (1 + 1e-9)));
      const past = its.filter((of) => row.kind === "kill" && fits(of) && (row.op === ">" ? of.value > line : of.value < line));
      const told = (which: Measured[]) => list([...new Set(which.map((of) => `${show(of)} ${of.stat} (${of.file})`))]);
      const says = `${row.name}: ${row.kind === "assume" ? `assumed ${line} ${unit} ±${row.percent}%` : `kill line ${row.op} ${line} ${unit}`} ${row.stat}`;
      if (its.length === 0) unmeasured.push(row);
      if (misfits.length > 0 && !block.named.has(`cause ${row.name}`)) off.push(`${says}, measured ${told(misfits)}. Add \`cause ${row.name} | <path>:<line>\`, or \`open:<unit>\` for the line while a unit measures it`);
      if (past.length > 0) crossed.push(`${says} was passed, ${told(past)}. Only the user lifts it, by moving or removing the line in a turn started by a message they typed; no cause or review does`);
    } else if (row.kind === "cause" && row.at !== null && block.scope.length > 0 && !isInScope(row.at, block.scope) && !block.named.has(`review ${row.at}`)) {
      due.push(`Review due: the cause of ${row.name}, ${row.at}, is outside the scope. Hand it to a readOnly pick and ask: ${QUESTIONS} Then add \`review ${row.at} | <its agent ID>\``);
    }
  }
  return { off, crossed, unmeasured, due };
}

function askValues(folder: string | null, rows: Criterion[]): string {
  const example = { v: 1, unit: "<unit>", values: [{ name: rows[0].name, side: "new", stat: rows[0].stat, value: 0, unit: rows[0].limit.unit, valid: true }] };
  return `Not measured yet: ${list(rows.map(({ name, stat, limit }) => `${name} ${stat} in ${limit.unit}`))}. Tell the unit that measures to write ${folder ?? "<folder of a values row>"}${path.sep}<unit>.values.json: ` +
    `${JSON.stringify(example)}, one name for each statistic, side "now" for today's value`;
}

/** The rows that are the user's and that a write changes, or takes away. */
function usersChanges(before: Block, after: Block, { measured, broken }: Values): string[] {
  const changes = rowsOf(before).filter((row) => {
    const next = after.named.get(keyOf(row));
    if (row.kind === "cause" || row.kind === "review" || next === null || (next && same(next, row))) return false;
    // An assumption or a kill line may be changed until it is measured, which nobody can tell when values cannot be read.
    return row.kind === "goal" || !next || broken.length > 0 || measured.some(({ side, name }) => side === "new" && name === row.name);
  }).map(keyOf);
  for (const key of ["values", "scope"] as const) if (before[key]?.length && !same(before[key], after[key])) changes.push(key);
  return changes;
}

/** Why these rows of the user's stay as they are, null when they need not. Who started the turn has to be known for that: an answer that is late or fails is none. */
async function whyNot(users: string[], typedByUser: () => Promise<boolean>): Promise<string | null> {
  if (users.length === 0) return null;
  try {
    return (await inTime("who started this turn was not told", typedByUser)) ? null : USERS;
  } catch (err) {
    return `${USERS} (${reasonOf(err)}: try again)`;
  }
}

/** What a gate that fails says; the tool then goes on as if there were no block. */
export const notChecked = (why: unknown) => `The premise block was not checked: ${reasonOf(why)}`;

/** The page held against the one it replaces: why it is refused, or what the writer is to know, "" for nothing. */
export async function checkPremises(beforePage: string | null, page: string, agent: string, typedByUser: () => Promise<boolean>): Promise<{ refusal?: string; note: string }> {
  const [before, after] = [readBlock(beforePage), readBlock(page)];
  const values = await readValues(after.values);
  const { off, crossed, unmeasured, due } = survey(after, values);
  const users = usersChanges(before, after, values);
  const why = await whyNot(users, typedByUser);
  const refused = [...after.problems, ...(why ? users.map((what) => `${what}: changed or removed. ${why}`) : [])];
  const rows = rowsOf(after);
  // Only here: a page saved without a scope is no broken one, and what else it says still counts at a pick.
  const placed = rows.filter((row) => row.kind === "cause" && row.at !== null);
  if (after.scope.length === 0 && placed.length > 0) refused.push(`${list(placed.map(keyOf))}: a cause with its place needs a \`scope\` row. Form: \`${FORM.scope}\``);
  for (const row of rows.filter((row) => !same(before.named.get(keyOf(row)), row))) {
    if (row.kind === "review" && row.agent === agent) refused.push(`${keyOf(row)}: that is yourself`);
    if (row.kind !== "kill") continue;
    const its = values.measured.filter((of) => of.side === "now" && of.file === row.source && of.name === row.name && of.stat === row.stat);
    const lacks = values.broken.length > 0 ? `values cannot be read: ${list(values.broken)}` : `${row.source} ${values.files.includes(row.source) ? `has no such value with side "now"` : "is not in the `values` folder"}`;
    if (its.length === 0 || its.some((of) => show(of) !== show(row.now))) refused.push(`${keyOf(row)}: now ${show(row.now)}, but ${its.length > 0 ? `${row.source} has ${list(its.map(show))}` : lacks}`);
  }
  if (refused.length > 0) return { refusal: `nothing was written, the premise block has ${refused.length} problem${refused.length > 1 ? "s" : ""}:\n- ${refused.join("\n- ")}`, note: "" };

  const unlisted = [...new Set(values.measured.map(({ name }) => name))].filter((name) => !rows.some((row) => row.name === name));
  const held = values.broken.length === 0 ? HELD : "";
  const notes = [
    ...[...off, ...due].map((what) => `${what}${held}`),
    ...crossed.map((what) => `${what}${HELD}`),
    ...(values.broken.length > 0 ? [`Values not read: ${list(values.broken)}`] : []),
    ...(unmeasured.length > 0 ? [`Not measured yet: ${list(unmeasured.map(({ name }) => name))}`] : []),
    ...(unlisted.length > 0 ? [`Measured, but in no row: ${list(unlisted)}`] : []),
  ];
  return { note: notes.length > 0 ? `\nPremise block:\n- ${notes.join("\n- ")}` : "" };
}

/** Why a page may not be deleted, null when it may: the user's rows would go with it, measured or not. */
export async function checkEnd(page: string | null, typedByUser: () => Promise<boolean>): Promise<string | null> {
  const users = usersChanges(readBlock(page), readBlock(null), noValues());
  const why = await whyNot(users, typedByUser);
  return why && `nothing was deleted, the premise block has rows that are the user's: ${list(users)}. ${why}`;
}

/** What the block of a page means for a `dev` pick: why none that builds is made, and what goes with one that is. Null = no block. */
export async function premisesAtPick(page: string, readsOnly: boolean): Promise<{ refusal?: string; notes: string[] } | null> {
  if (!havePremises(page)) return null;
  const block = readBlock(page);
  const values = await readValues(block.values);
  const { off, crossed, due, unmeasured } = survey(block, values);
  // Whoever hands out work must not be stopped by a gate that does not work. A line that a value passed was passed, whatever cannot be read beside it.
  const broken = [...block.problems, ...values.broken];
  const held = broken.length > 0 ? crossed : [...crossed, ...off, ...due];
  if (held.length > 0 && !readsOnly) return { refusal: `Nobody was picked: the premise block of your work page is unresolved, so no dev pick that builds. Read-only and orche picks pass.\n- ${held.join("\n- ")}`, notes: [] };
  const passed = crossed.map((what) => `${what}${HELD}`);
  if (broken.length > 0) return { notes: [...passed, notChecked(list(broken))] };
  return { notes: [...passed, ...due, ...(unmeasured.length > 0 ? [askValues(block.values, unmeasured)] : [])] };
}
