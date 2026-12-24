// Where this plugin's own files are: the daemon runs it as a bundle, so the code cannot tell from its own location.

import { readFileSync } from "node:fs";
import path from "node:path";
import { CONFIG_NAME, PASEO_HOME } from "./config-file.ts";

const LIVE_DIR = "Z:\\Work\\Project\\paseo-model-router";

/** The folder Paseo's config says the plugin is installed from; the usual one while the config cannot be read. */
export function pluginDir(paseoHome: string = PASEO_HOME): string {
  try {
    const dir = JSON.parse(readFileSync(path.join(paseoHome, CONFIG_NAME), "utf8"))?.plugins?.["model-router"]?.path;
    if (typeof dir === "string" && path.isAbsolute(dir)) return dir;
  } catch {
    // Being written, or not there.
  }
  return LIVE_DIR;
}
