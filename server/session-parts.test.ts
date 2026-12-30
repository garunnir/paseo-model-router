import assert from "node:assert/strict";
import { it } from "node:test";
import { sessionOf } from "../shared/session-category.ts";
import { partsOfKind } from "./session-parts.ts";

it("only the router hint and routing tools come from the router for a dev chat", async () => {
  const from = { policy: async () => null, roster: async () => null };
  const given = await partsOfKind({ ...sessionOf("root","dev"), cwd: "." }, from);
  assert.deepEqual(given.parts.map(p => p.id), ["hint"]);
  assert.deepEqual(given.tools, ["pick_model"]);
  assert.deepEqual(await partsOfKind({ ...sessionOf("reader","dev"), cwd: "." }, from), { parts: [], tools: [] });
});

it("the resident assistant is told to hand out work as cards, and nobody else is", async () => {
  const from = { policy: async () => null, roster: async () => null };
  const hint = async (labels: Record<string, string>) => {
    const root = sessionOf("root", "orche");
    const { parts } = await partsOfKind({ ...root, labels: { ...root.labels, ...labels }, cwd: "." }, from);
    return parts.find(({ id }) => id === "hint")!.text;
  };
  assert.match(await hint({ pas: "main" }), /as `launch` to `pas_card`.*yourself only for a one-shot, read-only lookup by a `reader`/);
  assert.doesNotMatch(await hint({}), /pas_card/);
});
