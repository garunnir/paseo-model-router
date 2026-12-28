// The premises of a work: the goal, the assumptions and the kill lines it is judged by, as rows of one optional block in its
// page, held against what the measuring units wrote (`<unit>.values.json`). Nothing of a comparison is kept: it is made from
// the files at each write and each `dev` pick. The block helps an orchestrator that wants to keep to it; whoever does not
// leaves it out, so nothing here guards against that. The form of a row is told only when one is refused or missing.

import { createReadStream } from "node:fs";
import { opendir } from "node:fs/promises";
import path from "node:path";
import { buffer } from "node:stream/consumers";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";

/** The gate runs in the process that serves every chat, on a folder that a page names. */
export const LIMITS = { entries: 2_000, files: 50, fileBytes: 65_536, rows: 500, waitMs: 2_000 } as const;

/** Verdicts by which the work goes on with the attempt, so what it assumes has to be measured and no kill line passed. */
const GOES_ON: readonly string[] = ["kept", "continue", "recommend"];
const GIVEN_UP: readonly string[] = ["reverted", "stopped"];
/** Verdicts after which the rows of an attempt may go. */
const CLOSED: readonly string[] = ["kept", ...GIVEN_UP];
const VERDICTS = [...GOES_ON, ...GIVEN_UP, "partial"];

const VALUES_FORM = "values <full path of a local folder>";
const SCOPE_FORM = "scope <folders from the repository's root, spaces between>";
const QUESTIONS = "Who owns this value? Would removing the dependency be simpler than correcting the value? What other way leads to the goal?";
const USERS = "That takes a turn started by a message the user typed; an answer in a dialog is none";

type Amount = { value: number; unit: string };
const slashed = (file: string) => path.posix.normalize(file.replaceAll("\\", "/"));
const attemptOf = ({ name }: { name: string }) => name.split(".", 1)[0];
const keyOf = ({ kind, name }: { kind: string; name: string }) => `${kind} ${name}`;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const show = ({ value, unit }: Amount) => `${value} ${unit}`;
const list = (texts: string[]) => `${texts.slice(0, 12).join(", ")}${texts.length > 12 ? ` and ${texts.length - 12} more` : ""}`;

const NUMBER = String.raw`(-?\d+(?:\.\d+)?)`;
const AMOUNT = String.raw`${NUMBER}\s*([^\s\d±][^\s±]*)`;
const amount = (value: string, unit: string): Amount => ({ value: Number(value), unit });
const STATISTIC: [string, RegExp] = ["statistic", /^(.+)$/];
/** The name of an attempt has no dot, that of a value starts with its attempt: a kill line can close that one alone, never the goal. */
const VALUE = /^[^\s.+]+\.\S+$/;
/** `fields` = those after the name, by position. `row` is given their groups in one list, then what follows them, such as a source. */
const shape = <R>(form: string, name: RegExp, fields: [string, RegExp][], row: (name: string, found: string[], rest: string[]) => R) => ({ form, name, fields, row });
const SHAPES = {
  goal: shape("goal <name> | <statistic> | <today> -> <target> <unit> | <source>", /^\S+$/,
    [STATISTIC, ["number with its unit", new RegExp(`^(?:${NUMBER}\\s*(?:->|→)\\s*)?${AMOUNT}$`)]],
    (name, [stat, today, value, unit]) => ({ kind: "goal" as const, name, stat, today: today && Number(today), limit: amount(value, unit) })),
  assume: shape("assume <attempt>.<name> | <statistic> | <number> <unit> ±<n>% | <source>", VALUE,
    [STATISTIC, ["number with its unit and ±<n>%", new RegExp(`^${AMOUNT}\\s*±\\s*(\\d+(?:\\.\\d+)?)\\s*%$`)]],
    (name, [stat, value, unit, percent]) => ({ kind: "assume" as const, name, stat, limit: amount(value, unit), percent: Number(percent) })),
  kill: shape("kill <attempt>.<name> | <statistic> | now <number> <unit> | stop > <number> <unit> | <unit>.values.json", VALUE,
    [STATISTIC, ["today's value", new RegExp(`^now\\s+${AMOUNT}$`)], ["line to stop at with its unit", new RegExp(`^stop\\s*([<>])\\s*${AMOUNT}$`)], ["source", /^(\S+\.values\.json)$/]],
    (name, [stat, now, nowUnit, op, stop, unit, source]) => ({ kind: "kill" as const, name, stat, limit: amount(stop, unit), op, now: amount(now, nowUnit), source })),
  // `at` is null while a unit still measures the cause.
  cause: shape("cause <attempt>.<name> | <path>:<line>, or open:<unit that measures it>", VALUE,
    [["path and line", /^(?:open:\S+|(.+:\d+))$/]], (name, [at]) => ({ kind: "cause" as const, name, at: at ? slashed(at) : null })),
  try: shape(`try <attempt> | <${VERDICTS.join(", ")}> [| user]`, /^[^\s.+]+$/,
    [["verdict", new RegExp(`^(${VERDICTS.join("|")})$`)]], (name, [verdict], rest) => ({ kind: "try" as const, name, verdict, byUser: rest.includes("user") })),
  // Named by what was reviewed, so a cause that changes is not reviewed yet.
  review: shape("review <path>:<line>, or <attempt>+<attempt> | <agent ID>", /^(.+:\d+|[^\s.+]+\+[^\s.+]+)$/,
    [["agent ID", /^(\S+)$/]], (name, [agent]) => ({ kind: "review" as const, name: slashed(name), agent })),
};
type Kind = keyof typeof SHAPES;
type Row = ReturnType<(typeof SHAPES)[Kind]["row"]>;
type RowOf<K extends Kind> = Extract<Row, { kind: K }>;
type Criterion = RowOf<"assume" | "kill">;

/** The row, or what is wrong with it. */
function readRow(kind: Kind, [name, ...fields]: string[]): Row | string {
  const { form, ...its } = SHAPES[kind];
  const found = its.fields.map(([, field], at) => field.exec(fields[at] ?? ""));
  const lacks = [...(its.name.test(name) ? [] : ["name as in the form"]), ...its.fields.flatMap(([what], at) => (found[at] ? [] : [`${what} in field ${at + 1}`]))];
  const row = lacks.length === 0 ? its.row(name, found.flatMap((groups) => groups!.slice(1)), fields.slice(found.length)) : null;
  if (row?.kind === "kill" && row.now.unit !== row.limit.unit) lacks.push("one unit for both numbers");
  return row && lacks.length === 0 ? row : `no ${lacks.join(", no ")}. Form: \`${form}\``;
}

/** `named` = the rows by kind and name, in the order of the page; null = one that cannot be read. */
type Block = { values: string | null; scope: string[]; named: Map<string, Row | null>; problems: string[] };
const emptyBlock = (): Block => ({ values: null, scope: [], named: new Map(), problems: [] });
const rowsOf = ({ named }: Block): Row[] => [...named.values()].filter((row) => row !== null);

/** Null = the page has no block. The rows of several count as one. A fence shown inside another one is text. */
export function readBlock(page: string | null): Block | null {
  let rows: string[] | null = null;
  let open: { mark: string; isBlock: boolean } | null = null;
  for (const line of (page ?? "").split(/\r?\n/)) {
    const [, mark, info] = /^ {0,3}(`{3,}|~{3,})([^`]*)$/.exec(line) ?? [];
    if (!open && mark) {
      open = { mark, isBlock: mark === "```" && info.trim() === "premise" };
      if (open.isBlock) rows ??= [];
    } else if (open && mark?.startsWith(open.mark) && info.trim() === "") open = null;
    else if (open?.isBlock && line.trim()) rows?.push(line.trim());
  }
  if (!rows) return null;
  const block = emptyBlock();
  if (open?.isBlock) block.problems.push("the block is not closed with ```");
  if (rows.length === 0) block.problems.push(`the block is empty. Its rows: ${[VALUES_FORM, SCOPE_FORM, ...Object.values(SHAPES).map(({ form }) => form)].map((form) => `\`${form}\``).join(" · ")}`);
  for (const line of rows) {
    const [, kind, rest] = /^(\S+)\s*(.*)$/.exec(line)!;
    if (kind === "values") {
      const isLocal = path.isAbsolute(rest) && !/^[\\/]{2}/.test(rest);
      if (!isLocal || block.values !== null) block.problems.push(`values: ${isLocal ? "there twice" : "no full path of a local folder"}. Form: \`${VALUES_FORM}\``);
      else block.values = path.normalize(rest);
    } else if (kind === "scope") {
      const folders = rest.split(/\s+/).filter(Boolean).map((folder) => slashed(folder.replace(/[\\/]+(\*\*)?$/, "")).toLowerCase());
      if (folders.some((folder) => /[*?]/.test(folder))) block.problems.push(`scope: a star is only for the end, as in Assets/Map/**. Form: \`${SCOPE_FORM}\``);
      block.scope = [...new Set([...block.scope, ...folders])].sort();
    } else if (Object.hasOwn(SHAPES, kind)) {
      const fields = rest.split("|").map((field) => field.trim());
      const row = readRow(kind as Kind, fields);
      const key = `${kind} ${typeof row === "string" ? fields[0] : row.name}`;
      if (block.named.has(key)) block.problems.push(`${key}: there twice`);
      else if (typeof row === "string") block.problems.push(`${key}: ${row}`);
      block.named.set(key, typeof row === "string" ? null : row);
    } else block.problems.push(`"${line.slice(0, 60)}" is no row. Rows start with ${["values", "scope", ...Object.keys(SHAPES)].join(", ")}`);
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

/** What it answers, or `late` when that takes too long. */
export const inTime = <T>(answer: Promise<T>, late: T): Promise<T> => Promise.race([answer, wait(LIMITS.waitMs, late, { ref: false })]);

async function readFolder(folder: string): Promise<Values> {
  const values = noValues();
  const because = (err: unknown) => (err instanceof z.ZodError ? `${err.issues[0].path.join(".")}: ${err.issues[0].message}` : String((err as Error).message)).slice(0, 200);
  let entries = 0;
  try {
    for await (const entry of await opendir(folder)) {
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
    try {
      // `end` is read too: one byte more than allowed tells a longer file.
      const bytes = await buffer(createReadStream(path.join(folder, file), { end: LIMITS.fileBytes }));
      if (bytes.length > LIMITS.fileBytes) throw new Error(`more than ${LIMITS.fileBytes} bytes`);
      // PowerShell puts a mark in front of the text.
      const read = ValuesSchema.parse(JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""))).values;
      if (values.measured.length + read.length > LIMITS.rows) throw new Error(`more than ${LIMITS.rows} rows in all files`);
      values.measured.push(...read.filter(({ valid }) => valid).map((value) => ({ ...value, file })));
    } catch (err) {
      values.broken.push(`${file}: ${because(err)}`);
    }
  }
  return values;
}

/** Never throws and never takes long: what cannot be read is in the answer. */
const readValues = async (folder: string | null): Promise<Values> =>
  folder === null ? noValues() : inTime(readFolder(folder), noValues(`${folder} was not read within ${LIMITS.waitMs / 1000} s`));

function survey(block: Block, { measured }: Values) {
  /** Rows a measurement does not fit and no path and line explains. `isOpen` = a unit measures the cause. */
  const off: { row: Criterion; says: string; isOpen: boolean }[] = [];
  const crossed: { row: Criterion; says: string }[] = [];
  const unmeasured: Criterion[] = [];
  /** Reviews that are needed. `attempt` = whose verdict waits for it; two attempts given up hold picks alone. */
  const due: { attempt: string | null; subject: string; why: string }[] = [];
  let lost: RowOf<"try"> | null = null;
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
      const cause = block.named.get(`cause ${row.name}`) as RowOf<"cause"> | null | undefined;
      if (its.length === 0) unmeasured.push(row);
      if (misfits.length > 0 && !cause?.at) off.push({ row, says: `${says}, measured ${told(misfits)}`, isOpen: Boolean(cause) });
      if (row.kind === "kill" && past.length > 0) crossed.push({ row, says: `${says} was passed, ${told(past)}` });
    } else if (row.kind === "cause" && row.at !== null && block.scope.length > 0) {
      const file = row.at.replace(/:\d+$/, "").toLowerCase();
      if (!block.scope.some((folder) => file === folder || file.startsWith(`${folder}/`))) due.push({ attempt: attemptOf(row), subject: row.at, why: `the cause of ${row.name}, ${row.at}, is outside the scope` });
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
 * What a write changes of the rows that are the user's. An assumption or a kill line may be changed until it is measured, and
 * goes with an attempt that is closed. The user's mark stands for the verdict it was given to.
 */
function usersChanges(before: Block, after: Block, { measured }: Values): string[] {
  const judged = (row: Row) => ({ ...row, source: null });
  const isClosed = (attempt: string) => rowsOf(before).some((row) => row.kind === "try" && row.name === attempt && CLOSED.includes(row.verdict));
  const changes = rowsOf(before).filter((row) => {
    const next = after.named.get(keyOf(row));
    if (next === null || (next && same(judged(next), judged(row)))) return false;
    if (row.kind !== "assume" && row.kind !== "kill") return row.kind === "goal";
    return next ? measured.some(({ side, name }) => side === "new" && name === row.name) : !isClosed(attemptOf(row));
  }).map((row) => `${keyOf(row)}: changed or removed`);
  for (const key of ["values", "scope"] as const) if (before[key]?.length && !same(before[key], after[key])) changes.push(`${key}: changed or removed`);
  changes.push(...rowsOf(after).filter((row) => row.kind === "try" && row.byUser && !same(before.named.get(keyOf(row)), row)).map((row) => `${keyOf(row)}: \`| user\` was added`));
  return changes.map((what) => `${what}. ${USERS}`);
}

/** Null, at once, when neither page has a block; else the check, which may take a while: answers what the writer is to know, "" for nothing, and throws with all that is refused. */
export function checkPremises(beforePage: string | null, page: string, agent: string, typedByUser: () => Promise<boolean>): (() => Promise<string>) | null {
  const [was, written] = [readBlock(beforePage), readBlock(page)];
  return was || written ? () => check(was ?? emptyBlock(), written ?? emptyBlock(), agent, typedByUser) : null;
}

async function check(before: Block, after: Block, agent: string, typedByUser: () => Promise<boolean>): Promise<string> {
  const values = await readValues(after.values ?? before.values);
  const { off, crossed, unmeasured, due } = survey(after, values);
  const rows = rowsOf(after);
  const isNew = (row: Row) => !same(before.named.get(keyOf(row)), row);
  const users = usersChanges(before, after, values);
  const refused = [...after.problems, ...(users.length > 0 && !(await inTime(typedByUser(), false)) ? users : [])];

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
  if (refused.length > 0) throw new Error(`nothing was written, the premise block has ${refused.length} problem${refused.length > 1 ? "s" : ""}:\n- ${refused.join("\n- ")}`);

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
  return notes.length > 0 ? `\nPremise block:\n- ${notes.join("\n- ")}` : "";
}

/** What the block of a page means for a `dev` pick: why none that builds is made, and what goes with one that is. Null = no block. */
export async function premisesAtPick(page: string, readsOnly: boolean): Promise<{ refusal?: string; notes: string[] } | null> {
  const block = readBlock(page);
  if (!block) return null;
  // Whoever hands out work must not be stopped by a gate that does not work.
  const unchecked = (why: string[]) => ({ notes: [`The premise block was not checked: ${list(why)}`] });
  if (block.problems.length > 0) return unchecked(block.problems);
  const values = await readValues(block.values);
  if (values.broken.length > 0) return unchecked(values.broken);
  const { off, due, unmeasured } = survey(block, values);
  const reviews = due.map(askReview);
  const holds = [...off.filter(({ isOpen }) => !isOpen).map(askCause), ...reviews];
  if (holds.length > 0 && !readsOnly) return { refusal: `Nobody was picked: the premise block of your work page is unresolved, so no dev pick that builds. Read-only and orche picks pass.\n- ${holds.join("\n- ")}`, notes: [] };
  return { notes: [...reviews, ...(unmeasured.length > 0 ? [askValues(block.values, unmeasured)] : [])] };
}
