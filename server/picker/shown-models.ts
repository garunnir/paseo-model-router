// Keeps Paseo's "shown models" (`agents.providers.<id>.shownModels`) on the models of the agent profiles. Pickers put those
// first and fold the rest away; the provider settings and the profile editor still list every model, which is why this never
// writes `models` (that replaces the list everywhere). client/web/model-rows.ts hides the folded rest where the app runs as a web page.

import type { RouterProfile } from "../../shared/route.ts";
import { withDaemon } from "../paseo/daemon-client.ts";

interface ProviderEntry {
  extends?: string;
  shownModels?: string[];
}

/** Provider → its profiles' models, in profile order. */
export function wantedModels(profiles: readonly Pick<RouterProfile, "provider" | "model">[]): Map<string, string[]> {
  const wanted = new Map<string, string[]>();
  for (const { provider, model } of profiles) {
    if (!model) continue;
    const ids = wanted.get(provider) ?? [];
    if (!ids.includes(model)) ids.push(model);
    wanted.set(provider, ids);
  }
  return wanted;
}

/** The providers whose shown models have to change. Off shows everything again; derived providers were never set here. */
export function shownModelChanges(
  providers: Readonly<Record<string, ProviderEntry>>,
  wanted: ReadonlyMap<string, string[]>,
  profileModelsOnly: boolean,
): [provider: string, shownModels: string[]][] {
  const target = profileModelsOnly
    ? [...wanted]
    : Object.entries(providers).filter(([, entry]) => entry.shownModels?.length).map(([id]): [string, string[]] => [id, []]);
  return target.filter(
    ([id, ids]) => !providers[id]?.extends && JSON.stringify(providers[id]?.shownModels ?? []) !== JSON.stringify(ids),
  );
}

export async function syncPickerModels(profileModelsOnly: boolean): Promise<void> {
  await withDaemon("model-router-picker", async (daemon) => {
    const { config } = await daemon.getDaemonConfig();
    const wanted = wantedModels((config.agentProfiles ?? []).map((p) => ({ provider: p.provider, model: p.model ?? null })));
    for (const [provider, shownModels] of shownModelChanges(config.providers ?? {}, wanted, profileModelsOnly)) {
      await daemon.patchDaemonConfig({ providers: { [provider]: { shownModels } } });
    }
  });
}
