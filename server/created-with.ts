// Antigravity keeps the system prompt a conversation was created with and puts what a later open sends behind it, unless the
// whole of it is the same to the letter (measured, agy 1.6.6). What it still has is therefore not sent again. Every other
// provider replaces the prompt or compares it itself, and loses what is left out.

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/** One piece of what this plugin tells a session. `id` stays the same when the text changes. */
export interface Block {
  id: string;
  title: string;
  text: string;
}
interface Opening {
  agentId: string;
  provider: string;
  reason: string;
}
interface Sent {
  category: string;
  blocks: { id: string; title: string; hash: string }[];
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

export interface Sending {
  /** Where this plugin keeps what each conversation was created with. */
  folder: string;
  /** Whose instructions these are, for the note on a change. */
  owner: string;
  opening: Opening;
  category: string;
  /** The session as Paseo has it. Without a saved conversation a refresh begins a new one. */
  stored: () => Promise<{ agent: { persistence?: unknown } } | null>;
}

/** The texts this open has to send. A record that cannot be read or written costs a repetition, never an instruction. */
export async function textsToSend({ folder, owner, opening, category, stored }: Sending, blocks: Block[]): Promise<string[]> {
  const all = blocks.map(({ text }) => text);
  if (opening.provider !== "antigravity") return all;
  const file = path.join(folder, `${opening.agentId}.json`);
  const now: Sent = { category, blocks: blocks.map(({ id, title, text }) => ({ id, title, hash: hash(text) })) };
  // One that cannot be read is no proof of a new conversation: taken for one, it would be noted as told what it was not.
  const live = opening.reason === "refresh" ? (await stored().catch(() => null))?.agent : undefined;
  if (opening.reason === "create" || (live && !live.persistence)) {
    await mkdir(folder, { recursive: true })
      .then(() => writeFile(file, JSON.stringify(now)))
      .catch((error) => console.error(`[${owner}] what a conversation was created with is not recorded:`, error));
    return all;
  }
  const before = await readFile(file, "utf8").then((text) => JSON.parse(text) as Sent).catch((error) => {
    if (error?.code !== "ENOENT") console.error(`[${owner}] what a conversation was created with is not readable:`, error);
    return null;
  });
  // Atom's line of a new category takes back the rules that came with the old one, those both have too.
  if (!before || before.category !== category) return all;
  const changed = blocks.filter((_, at) => !before.blocks.some(({ id, hash }) => id === now.blocks[at].id && hash === now.blocks[at].hash));
  const gone = before.blocks.filter(({ id }) => !blocks.some((block) => block.id === id));
  if (!changed.length && !gone.length) return [];
  const names = (some: { title: string }[]) => some.map(({ title }) => title).join(", ");
  const note = [
    `Update of what ${owner} told you at the start of this conversation. What is not named here still holds.`,
    ...(changed.length ? [`Replaced by the text below, whatever an earlier one of that name says: ${names(changed)}.`] : []),
    ...(gone.length ? [`No longer in force: ${names(gone)}.`] : []),
  ].join("\n");
  return [note, ...changed.map(({ text }) => text)];
}
