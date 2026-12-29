// What each kind of session is given in a folder, from the files on disk: the answer of `cli.ts --injection`.

import { CATEGORIES } from "../shared/policy.ts";
import { AUDIENCE_LABEL, type Audience, CATEGORY_LABEL, sessionOf } from "../shared/session-category.ts";
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { outside } from "./outside.ts";
import { CONFIG_NAME } from "./paseo/config-file.ts";
import { loadRoster, loadSettings } from "./paseo/policy-file.ts";
import { type PartSources, partsOfKind } from "./session-parts.ts";

const AUDIENCES: readonly Audience[] = ["root", "delegated", "reviewer", "reader", "helper", "queue", "none"];

/**
 * Printed as one line of JSON and read by `Tools/paseo-livecheck` in Project_Pictureless, so its shape is not to change:
 *
 *     { kinds: [{ audience: { id, label }, category: { id, label }, session, parts, tools }] }
 *
 * - `kinds`: every audience with every category. `id` is the code's word, `label` what the user reads.
 * - `session`: the facts of an open request (`SessionFacts`) that make a session one of this kind.
 * - `parts`: `{ id, title, source, text, when? }` (`SessionPart`), in the order they are given. One with `when.model` is
 *   given only to a session that runs that model; it stands at the place it has there.
 * - `tools`: the names of the tools the session is given, in order.
 *
 * What the plugin log would say of a piece left out goes to stderr.
 */
export async function injectionAnswer(paseoHome: string, cwd: string) {
  const { settings, source } = loadSettings(paseoHome);
  if (!settings) console.error(`[model-router] ${source} cannot be read: sessions are given what the default settings say.`);
  const roster = loadRoster(paseoHome);
  if (!roster) console.error("[model-router] the roster cannot be read: sessions are told no nicknames.");
  const from: PartSources = { policy: async () => settings, roster: async () => roster };
  const kinds = AUDIENCES.flatMap((audience) => CATEGORIES.map((category) => ({ audience, category })));
  const result = await Promise.all(
    kinds.map(async ({ audience, category }) => {
        const session = sessionOf(audience, category);
        return {
          audience: { id: audience, label: AUDIENCE_LABEL[audience] },
          category: { id: category, label: CATEGORY_LABEL[category] },
          session,
          ...(await partsOfKind({ ...session, cwd }, from)),
        };
      }),
  );
  try {
    const atom = JSON.parse(readFileSync(path.join(paseoHome, CONFIG_NAME), "utf8")).plugins?.atom;
    if (!atom || atom.enabled === false || !path.isAbsolute(atom.path)) throw new Error();
    const { nodeBin, run } = outside();
    const { stdout } = await run(nodeBin, [path.join(atom.path, "server", "parts-cli.ts"),
      "--home", paseoHome, "--cwd", cwd, "--sessions", JSON.stringify(result.map(k => k.session))], { timeout: 5000 });
    const part = z.object({ id: z.string(), title: z.string(), text: z.string(), source: z.string(), when: z.object({ model: z.string() }).optional() });
    const sessions = z.array(z.object({ parts: z.array(part), tools: z.array(z.string()) })).length(result.length).parse(JSON.parse(stdout).sessions);
    return { kinds: result.map((k, i) => ({ ...k, parts: [...sessions[i].parts, ...k.parts], tools: [...sessions[i].tools, ...k.tools] })) };
  } catch {
    console.error("[model-router] Atom preview unavailable. Check plugin path, database and 5 s timeout.");
    return { kinds: result };
  }
}
