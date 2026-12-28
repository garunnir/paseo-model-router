// The premises of a work: the goal, the assumptions and the kill lines it is judged by, as rows of one optional block in its
// page, held against what the measuring units wrote (`<unit>.values.json`). Nothing of a comparison is kept: it is made from
// the files at each write and each `dev` pick. The block helps an orchestrator that wants to keep to it; whoever does not
// leaves it out, so nothing here guards against that. The form of a row is told only when one is refused or missing.

import { createReadStream } from "node:fs";
import { lstat, opendir } from "node:fs/promises";
import path from "node:path";
import { buffer } from "node:stream/consumers";
import { z } from "zod";

/** The gate runs in the process that serves every chat, on a folder that a page names. */
export const LIMITS = { entries: 2_000, files: 50, fileBytes: 65_536, rows: 500, waitMs: 2_000 } as const;

/** Verdicts by which the work goes on with the attempt, so what it assumes has to be measured and no kill line passed. */
const GOES_ON: readonly string[] = ["kept", "continue", "recommend"];
const GIVEN_UP: readonly string[] = ["reverted", "stopped"];
/** Verdicts after which the rows of an attempt may go. */
const CLOSED: readonly string[] = ["kept", ...GIVEN_UP];
const VERDICTS = [...GOES_ON, ...GIVEN_UP, "partial"];

const FORM = {
  values: "values <full path of a local folder>",
  scope: "scope <folders from the repository's root, spaces between>",
  goal: "goal <name> | <statistic> | <today> -> <target> <unit>",
  assume: "assume <attempt>.<name> | <statistic> | <number> <unit> ±<n>%",
  kill: "kill <attempt>.<name> | <statistic> | now <number> <unit> | stop > <number> <unit> | <unit>.values.json",
  cause: "cause <attempt>.<name> | <path>:<line>, or open:<unit that measures it>",
  try: `try <attempt> | <${VERDICTS.join(", ")}> [| user]`,
  review: "review <path>:<line>, or <attempt>+<attempt> | <agent ID>",
} as const;
const QUESTIONS = "Who owns this value? Would removing the dependency be simpler than correcting the value? What other way leads to the goal?";
const USERS = "That takes a turn started by a message the user typed; an answer in a dialog is none";

type Amount = { value: number; unit: string };
type Goal = { kind: "goal"; name: string; stat: string; today: number | null; limit: Amount };
type Assume = { kind: "assume"; name: string; stat: string; limit: Amount; percent: number };
type Kill = { kind: "kill"; name: string; stat: string; now: Amount; op: string; limit: Amount; source: string };
/** `at` = path and line; null while a unit still measures the cause. */
type Cause = { kind: "cause"; name: string; at: string | null };
type Try = { kind: "try"; name: string; verdict: string; byUser: boolean };
/** Named by what was reviewed, so a cause that changes is not reviewed yet. */
type Review = { kind: "review"; name: string; agent: string };
type Row = Goal | Assume | Kill | Cause | Try | Review;
type Criterion = Assume | Kill;

const slashed = (file: string) => file.replaceAll("\\", "/").replace(/^(\.\/)+/, "");
const attemptOf = ({ name }: { name: string }) => name.split(".", 1)[0];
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

/** The name of an attempt has no dot, that of a value starts with its attempt: a kill line can close that one alone, never the goal. */
const isAttempt = (name: string) => /^[^\s.+]+$/.test(name);
const isValue = (name: string) => /^[^\s.+]+\.\S+$/.test(name);
const hasLine = (place: string) => /.:\d+$/.test(place);

/** Reads the fields of a row by their places, those after the last one it knows are free. Puts what the row lacks in `lacks`. */
const READ: Readonly<Record<Row["kind"], (name: string, fields: string[], lacks: string[]) => Row>> = {
  goal(name, [stat, amounts = ""], lacks) {
    const [target, today, ...more] = amounts.split(/->|→/).reverse();
    const limit = amountOf(target);
    if (!name || /\s/.test(name)) lacks.push("name in one word");
    if (!stat) lacks.push("statistic");
    lacks.push(...lacksOf("target number", limit));
    if (more.length > 0 || (today !== undefined && !Number.isFinite(numberOf(today)))) lacks.push("single number before the arrow");
    return { kind: "goal", name, stat, today: today === undefined ? null : numberOf(today), limit };
  },
  assume(name, [stat, assumed = ""], lacks) {
    const [amount, tolerance = ""] = assumed.split("±");
    const limit = amountOf(amount);
    const percent = tolerance.endsWith("%") ? numberOf(tolerance.slice(0, -1)) : NaN;
    if (!isValue(name)) lacks.push("name as in the form");
    if (!stat) lacks.push("statistic");
    lacks.push(...lacksOf("assumed number", limit));
    if (!(percent >= 0)) lacks.push("tolerance as ±<n>%");
    return { kind: "assume", name, stat, limit, percent };
  },
  kill(name, [stat, today = "", line = "", source = ""], lacks) {
    const now = amountOf(today.startsWith("now ") ? today.slice(4) : "");
    const beyond = line.startsWith("stop") ? line.slice(4).trim() : "";
    const limit = amountOf(beyond.slice(1));
    if (!isValue(name)) lacks.push("name as in the form");
    if (!stat) lacks.push("statistic");
    lacks.push(...lacksOf("today's value", now), ...lacksOf("number to stop at", limit));
    if (beyond && !"<>".includes(beyond[0])) lacks.push("< or > after stop");
    if (now.unit && limit.unit && now.unit !== limit.unit) lacks.push("one unit for both numbers");
    if (!source.endsWith(".values.json")) lacks.push("source");
    return { kind: "kill", name, stat, now, op: beyond[0], limit, source };
  },
  cause(name, [place = ""], lacks) {
    const isOpen = place.startsWith("open:") && place.length > 5;
    if (!isValue(name)) lacks.push("name as in the form");
    if (!isOpen && !hasLine(place)) lacks.push("path and line");
    return { kind: "cause", name, at: isOpen ? null : slashed(place) };
  },
  try(name, [verdict = "", ...more], lacks) {
    if (!isAttempt(name)) lacks.push("name as in the form");
    if (!VERDICTS.includes(verdict)) lacks.push("verdict");
    return { kind: "try", name, verdict, byUser: more.includes("user") };
  },
  review(name, [agent = ""], lacks) {
    const attempts = name.split("+");
    if (!hasLine(name) && !(attempts.length === 2 && attempts.every(isAttempt))) lacks.push("path and line, or two attempts");
    if (!agent) lacks.push("agent ID");
    return { kind: "review", name: slashed(name), agent };
  },
};

/** `named` = the rows by kind and name, in the order of the page; null = one that cannot be read. */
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
      isBlock = line.trimEnd() === "```premise";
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
      if (folders.some((folder) => /[*?]/.test(folder))) block.problems.push(`scope: a star is only for the end, as in Assets/Map/**. Form: \`${FORM.scope}\``);
      block.scope = [...new Set([...block.scope, ...folders])].sort();
    } else if (Object.hasOwn(READ, kind)) {
      const [name, ...fields] = rest.split("|").map((field) => field.trim());
      const lacks: string[] = [];
      const row = READ[kind as Row["kind"]](name, fields, lacks);
      if (block.named.has(keyOf(row))) block.problems.push(`${keyOf(row)}: there twice`);
      else if (lacks.length > 0) block.problems.push(`${keyOf(row)}: no ${lacks.join(", no ")}. Form: \`${FORM[row.kind]}\``);
      block.named.set(keyOf(row), lacks.length > 0 ? null : row);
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

/** What the work answers, or `late` when that takes too long; the signal then tells the work to stop. */
export async function inTime<T>(work: (signal: AbortSignal) => Promise<T>, late: T): Promise<T> {
  const stop = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const tooLate = new Promise<T>((done) => (timer = setTimeout(() => (stop.abort(), done(late)), LIMITS.waitMs)));
  return Promise.race([work(stop.signal), tooLate]).finally(() => clearTimeout(timer));
}

async function readFolder(folder: string, signal: AbortSignal): Promise<Values> {
  const values = noValues();
  const because = (err: unknown) => (err instanceof z.ZodError ? `${err.issues[0].path.join(".")}: ${err.issues[0].message}` : String((err as Error).message)).slice(0, 200);
  let entries = 0;
  let rows = 0;
  try {
    if (!(await lstat(folder)).isDirectory()) throw new Error(`${folder} is no folder`);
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

/** Never throws for what is in the folder: what cannot be read is in the answer. */
const readValues = async (folder: string | null): Promise<Values> =>
  folder === null ? noValues() : inTime((signal) => readFolder(folder, signal), noValues(`${folder} was not read within ${LIMITS.waitMs / 1000} s`));

/** A path out of the repository, or one that goes up on its way, is in no scope. */
function isInScope(at: string, scope: string[]): boolean {
  const file = at.replace(/:\d+$/, "").toLowerCase();
  if (file.startsWith("/") || file.includes(":") || file.split("/").includes("..")) return false;
  return scope.some((folder) => file === folder || file.startsWith(`${folder}/`));
}

function survey(block: Block, { measured }: Values) {
  /** Rows a measurement does not fit and no path and line explains. `isOpen` = a unit measures the cause. */
  const off: { row: Criterion; says: string; isOpen: boolean }[] = [];
  const crossed: { row: Criterion; says: string }[] = [];
  const unmeasured: Criterion[] = [];
  /** Reviews that are needed. `attempt` = whose verdict waits for it; two attempts given up hold picks alone. */
  const due: { attempt: string | null; subject: string; why: string }[] = [];
  let lost: Try | null = null;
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
      const cause = block.named.get(`cause ${row.name}`) as Cause | null | undefined;
      if (its.length === 0) unmeasured.push(row);
      if (misfits.length > 0 && !cause?.at) off.push({ row, says: `${says}, measured ${told(misfits)}`, isOpen: Boolean(cause) });
      if (row.kind === "kill" && past.length > 0) crossed.push({ row, says: `${says} was passed, ${told(past)}` });
    } else if (row.kind === "cause" && row.at !== null && block.scope.length > 0) {
      if (!isInScope(row.at, block.scope)) due.push({ attempt: attemptOf(row), subject: row.at, why: `the cause of ${row.name}, ${row.at}, is outside the scope` });
    } else if (row.kind === "try") {
      const isLost = GIVEN_UP.includes(row.verdict);
      if (lost && isLost) due.push({ attempt: null, subject: `${lost.name}+${row.name}`, why: `${lost.name} ${lost.verdict} and ${row.name} ${row.verdict}, one after the other` });
      // The next pair starts anew.
      lost = isLost && !lost ? row : null;
    }
  }
  return { off, crossed, unmeasured, due: due.filter(({ subject }) => !block.named.get(`review ${subject}`)) };
}
type Survey = ReturnType<typeof survey>;

const askReview = ({ why, subject }: Survey["due"][number]) => `Review due: ${why}. Hand it to a readOnly pick and ask: ${QUESTIONS} Then add \`review ${subject} | <its agent ID>\``;
const askCause = ({ row, says }: Survey["off"][number]) => `${says}. Add \`cause ${row.name} | <path>:<line>\`, or \`open:<unit>\` for the line while a unit measures it`;
function askValues(folder: string | null, rows: Criterion[]): string {
  const example = { v: 1, unit: "<unit>", values: [{ name: rows[0].name, side: "new", stat: rows[0].stat, value: 0, unit: rows[0].limit.unit, valid: true }] };
  return `Not measured yet: ${list(rows.map(({ name, stat, limit }) => `${name} ${stat} in ${limit.unit}`))}. Tell the unit that measures to write ${folder ?? "<folder of a values row>"}${path.sep}<unit>.values.json: ` +
    `${JSON.stringify(example)}, one name for each statistic, side "now" for today's value`;
}

/**
 * What a write changes of the rows that are the user's. An assumption or a kill line may be changed until it is measured, which
 * nobody can tell when values cannot be read, and goes with an attempt that is closed. The user's mark stands for the verdict
 * it was given to.
 */
function usersChanges(before: Block, after: Block, { measured, broken }: Values): string[] {
  const judged = (row: Row) => ({ ...row, source: null });
  const isClosed = (attempt: string) => rowsOf(before).some((row) => row.kind === "try" && row.name === attempt && CLOSED.includes(row.verdict));
  const changes = rowsOf(before).filter((row) => {
    const next = after.named.get(keyOf(row));
    if (next === null || (next && same(judged(next), judged(row)))) return false;
    if (row.kind !== "assume" && row.kind !== "kill") return row.kind === "goal";
    return next ? broken.length > 0 || measured.some(({ side, name }) => side === "new" && name === row.name) : !isClosed(attemptOf(row));
  }).map((row) => `${keyOf(row)}: changed or removed`);
  for (const key of ["values", "scope"] as const) if (before[key]?.length && !same(before[key], after[key])) changes.push(`${key}: changed or removed`);
  changes.push(...rowsOf(after).filter((row) => row.kind === "try" && row.byUser && !same(before.named.get(keyOf(row)), row)).map((row) => `${keyOf(row)}: \`| user\` was added`));
  return changes.map((what) => `${what}. ${USERS}`);
}

/** What a gate that fails says; the tool then goes on as if there were no block. */
export const notChecked = (why: string) => `The premise block was not checked: ${why}`;

/** The page held against the one it replaces: why it is refused, or what the writer is to know, "" for nothing. */
export async function checkPremises(beforePage: string | null, page: string, agent: string, typedByUser: () => Promise<boolean>): Promise<{ refusal?: string; note: string }> {
  const [before, after] = [readBlock(beforePage), readBlock(page)];
  const values = await readValues(after.values);
  const { off, crossed, unmeasured, due } = survey(after, values);
  const rows = rowsOf(after);
  const isNew = (row: Row) => !same(before.named.get(keyOf(row)), row);
  const users = usersChanges(before, after, values);
  const refused = [...after.problems, ...(users.length > 0 && !(await inTime(typedByUser, false)) ? users : [])];

  for (const row of rows) {
    const refuse = (what: string) => void refused.push(`${keyOf(row)}: ${what}`);
    if (row.kind === "review" && isNew(row) && row.agent === agent) refuse("that is yourself");
    const verdict = after.named.get(`try ${attemptOf(row)}`);
    if (row.kind === "kill" && (isNew(row) || (verdict && isNew(verdict)))) {
      const its = values.measured.filter((of) => of.side === "now" && of.file === row.source && of.name === row.name && of.stat === row.stat);
      const lacks = values.broken.length > 0 ? `values cannot be read: ${list(values.broken)}` : `${row.source} ${values.files.includes(row.source) ? `has no such value with side "now"` : "is not in the `values` folder"}`;
      if (its.length === 0 || its.some((of) => !same(show(of), show(row.now)))) refuse(`now ${show(row.now)}, but ${its.length > 0 ? `${row.source} has ${list(its.map(show))}` : lacks}`);
    }
    if (row.kind !== "try" || !isNew(row)) continue;
    const ofIt = (of: { row: Row }) => attemptOf(of.row) === row.name;
    const no = `no verdict "${row.verdict}"`;
    if (values.broken.length > 0) refuse(`${no}, as values cannot be read: ${list(values.broken)}`);
    const waits = [...off.filter(ofIt).map(askCause), ...due.filter(({ attempt }) => attempt === row.name).map(askReview)];
    if (GOES_ON.includes(row.verdict)) {
      const missing = unmeasured.filter((of) => of.kind === "assume" && ofIt({ row: of }));
      if (missing.length > 0) waits.push(askValues(after.values, missing));
      if (!row.byUser) waits.push(...crossed.filter(ofIt).map(({ says }) => `${says}. Write stopped or reverted, or \`| user\` when the user decides`));
    }
    for (const what of waits) refuse(`${no}. ${what}`);
    const hasGround = row.byUser || crossed.some(ofIt) || rows.some((of) => of.kind === "cause" && of.at !== null && ofIt({ row: of }));
    // The cause of a mismatch is a ground too, and unread values may hold one.
    if (row.verdict === "stopped" && !hasGround && waits.length === 0 && values.broken.length === 0) refuse("stopped, but no kill line was passed, no cause names a path and line, and it is not marked `| user`");
  }
  if (refused.length > 0) return { refusal: `nothing was written, the premise block has ${refused.length} problem${refused.length > 1 ? "s" : ""}:\n- ${refused.join("\n- ")}`, note: "" };

  const unlisted = [...new Set(values.measured.map(({ name }) => name))].filter((name) => !rows.some((row) => row.name === name));
  const notes = after.named.size === 0 ? [] : [
    ...off.map((each) => (each.isOpen ? `${each.says}. Cause still open: no verdict on ${attemptOf(each.row)}` : `${askCause(each)}. Until then: no verdict on ${attemptOf(each.row)}, no dev pick that builds`)),
    ...crossed.map(({ says }) => says),
    ...due.map((each) => `${askReview(each)}. Until then: no dev pick that builds`),
    ...(values.broken.length > 0 ? [`Values not read, so no verdict passes: ${list(values.broken)}`] : []),
    ...(unmeasured.length > 0 ? [`Not measured yet: ${list(unmeasured.map(({ name }) => name))}`] : []),
    ...(unlisted.length > 0 ? [`Measured, but in no row: ${list(unlisted)}`] : []),
    ...(after.scope.length === 0 && rows.some((row) => row.kind === "cause" && row.at !== null) ? ["No `scope` row, so no cause can call for a review"] : []),
  ];
  return { note: notes.length > 0 ? `\nPremise block:\n- ${notes.join("\n- ")}` : "" };
}

/** What the block of a page means for a `dev` pick: why none that builds is made, and what goes with one that is. Null = no block. */
export async function premisesAtPick(page: string, readsOnly: boolean): Promise<{ refusal?: string; notes: string[] } | null> {
  if (!havePremises(page)) return null;
  const block = readBlock(page);
  // Whoever hands out work must not be stopped by a gate that does not work.
  if (block.problems.length > 0) return { notes: [notChecked(list(block.problems))] };
  const values = await readValues(block.values);
  if (values.broken.length > 0) return { notes: [notChecked(list(values.broken))] };
  const { off, due, unmeasured } = survey(block, values);
  const reviews = due.map(askReview);
  const holds = [...off.filter(({ isOpen }) => !isOpen).map(askCause), ...reviews];
  if (holds.length > 0 && !readsOnly) return { refusal: `Nobody was picked: the premise block of your work page is unresolved, so no dev pick that builds. Read-only and orche picks pass.\n- ${holds.join("\n- ")}`, notes: [] };
  return { notes: [...reviews, ...(unmeasured.length > 0 ? [askValues(block.values, unmeasured)] : [])] };
}
