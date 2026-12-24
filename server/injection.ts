// What each kind of session is given in a folder, from the files on disk: the answer of `cli.ts --injection`. What the
// plugin log would say of a piece left out goes to stderr.

import { CATEGORIES } from "../shared/policy.ts";
import { AUDIENCE_LABEL, type Audience, CATEGORY_LABEL, sessionOf } from "../shared/session-category.ts";
import { createMemoryStore, memoryFile } from "./memory/memory-store.ts";
import { modelsWithRules } from "./model-rules.ts";
import { pluginDir } from "./paseo/plugin-dir.ts";
import { loadRoster, loadSettings } from "./paseo/policy-file.ts";
import { type PartSources, sessionParts } from "./session-parts.ts";

const AUDIENCES: readonly Audience[] = ["root", "delegated", "helper", "queue", "none"];

export async function injectionAnswer(paseoHome: string, cwd: string) {
  const dir = pluginDir(paseoHome);
  const { settings, source } = loadSettings(paseoHome);
  if (!settings) console.error(`[model-router] ${source} cannot be read: sessions are given what the default settings say.`);
  const roster = loadRoster(paseoHome);
  if (!roster) console.error("[model-router] the roster cannot be read: sessions are told no nicknames.");
  const from: PartSources = { policy: async () => settings, roster: async () => roster, memory: createMemoryStore(memoryFile(paseoHome)), dir };
  const models = await modelsWithRules(dir);
  const kinds = AUDIENCES.flatMap((audience) => CATEGORIES.map((category) => ({ audience, category })));
  return {
    kinds: await Promise.all(
      kinds.map(async ({ audience, category }) => {
        const session = sessionOf(audience, category);
        return {
          audience: { id: audience, label: AUDIENCE_LABEL[audience] },
          category: { id: category, label: CATEGORY_LABEL[category] },
          session,
          // No creation hook runs for a session of Paseo's own and it has no record yet as it opens, so its model is not known.
          ...(await sessionParts({ ...session, cwd }, audience === "none" ? [] : models, from)),
        };
      }),
    ),
  };
}
