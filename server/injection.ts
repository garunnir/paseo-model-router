// What each kind of session is given in a folder, from the files on disk: the answer of `cli.ts --injection`.

import { CATEGORIES } from "../shared/policy.ts";
import { AUDIENCE_LABEL, type Audience, CATEGORY_LABEL, sessionOf } from "../shared/session-category.ts";
import { createMemoryStore, memoryFile } from "./memory/memory-store.ts";
import { modelsWithRules } from "./model-rules.ts";
import { pluginDir } from "./paseo/plugin-dir.ts";
import { loadRoster, loadSettings } from "./paseo/policy-file.ts";
import { type PartSources, sessionParts } from "./session-parts.ts";
import { createWorkPages } from "./work/work-pages.ts";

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
  const dir = pluginDir(paseoHome);
  const { settings, source } = loadSettings(paseoHome);
  if (!settings) console.error(`[model-router] ${source} cannot be read: sessions are given what the default settings say.`);
  const roster = loadRoster(paseoHome);
  if (!roster) console.error("[model-router] the roster cannot be read: sessions are told no nicknames.");
  const from: PartSources = { policy: async () => settings, roster: async () => roster, memory: createMemoryStore(memoryFile(paseoHome)), page: createWorkPages(() => dir).read, dir };
  const models = await modelsWithRules(dir).catch((err) => {
    console.error("[model-router] model rules skipped:", err);
    return [];
  });
  const kinds = AUDIENCES.flatMap((audience) => CATEGORIES.map((category) => ({ audience, category })));
  return {
    kinds: await Promise.all(
      kinds.map(async ({ audience, category }) => {
        const session = sessionOf(audience, category);
        return {
          audience: { id: audience, label: AUDIENCE_LABEL[audience] },
          category: { id: category, label: CATEGORY_LABEL[category] },
          session,
          ...(await sessionParts({ ...session, cwd }, models, from)),
        };
      }),
    ),
  };
}
