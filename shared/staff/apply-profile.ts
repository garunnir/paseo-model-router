// Puts an agent profile on a chat through the plugin's composer API.

import { z } from "zod";
import type { RouterProfile } from "../route.ts";

type ProfileOptions = Record<string, z.core.util.JSONType>;

/** The part of Paseo's PluginComposer used here; shared code cannot import the client module, not even its types. */
interface ProfileTarget {
  readonly agent: { readonly provider: string | null };
  setProvider(provider: string): Promise<void>;
  setModel(modelId: string): Promise<void>;
  setMode(modeId: string): Promise<void>;
  setThinking(thinkingOptionId: string): Promise<void>;
  setOptions(patch: ProfileOptions): Promise<void>;
}

/**
 * Applies an agent profile field by field. Provider and model come first: each resets what depends on it.
 * Options another of `profiles` sets on this provider are cleared, or they would stay on from the last pick.
 */
export async function applyThroughComposer(
  composer: ProfileTarget,
  profile: RouterProfile,
  profiles: readonly RouterProfile[],
): Promise<void> {
  if (profile.provider !== composer.agent.provider) await composer.setProvider(profile.provider);
  if (profile.model) await composer.setModel(profile.model);
  if (profile.modeId) await composer.setMode(profile.modeId);
  if (profile.thinkingOptionId) await composer.setThinking(profile.thinkingOptionId);
  const cleared = profiles
    .filter((other) => other.provider === profile.provider)
    .flatMap((other) => Object.keys(other.options ?? {}).map((key) => [key, null] as const));
  const options = { ...Object.fromEntries(cleared), ...profile.options } as ProfileOptions;
  if (Object.keys(options).length > 0) await composer.setOptions(options);
}
