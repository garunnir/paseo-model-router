// What is outside this plugin and where: folders, programs, the environment, and the one way to start a process. Nothing here or in what reads it has a
// default, so code that was not told where it runs throws instead of finding the user's data. `real.ts` tells the plugin and
// the scripts, `testOutside` in `test-folder.ts` a test.

export interface Outside {
  /** Paseo's home folder. */
  readonly paseoHome: string;
  /** Where the plugin is installed, for as long as Paseo's config cannot say. */
  readonly usualPluginDir: string;
  /** Project_Pictureless, where the monthly counts are made and kept. */
  readonly gameRepo: string;
  /** The script that writes the token-free usage ledger. */
  readonly usageRecorder: string;
  readonly paseoBin: string;
  readonly opencodeBin: string;
  /** Node itself, as a full path. Throws when there is none. */
  readonly nodeBin: string;
  readonly env: Readonly<NodeJS.ProcessEnv>;
  readonly run: (command: string, args: string[], options?: { cwd?: string; timeout?: number; env?: NodeJS.ProcessEnv; signal?: AbortSignal }) => Promise<{ stdout: string }>;
}

let told: Outside | undefined;

/** Once in a process and for good: a test cannot be led out of its folder by a later call, nor by changing what it was given. */
export function setOutside(outside: Outside): void {
  if (told) throw new Error("what is outside the plugin was already set in this process");
  told = Object.freeze(outside);
}

export function outside(): Outside {
  if (!told) throw new Error("nobody said what is outside the plugin: a test calls `testOutside` first (server/test-folder.ts)");
  return told;
}
