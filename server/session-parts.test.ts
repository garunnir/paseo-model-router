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
