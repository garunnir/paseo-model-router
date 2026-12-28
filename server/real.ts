// The user's own machine. Importing this file points the code at it, so only what is meant to work there does: the plugin's
// entry, the CLI and `try-mode.ts`. `outside.test.ts` holds everything else to that.

import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execCommand } from "@getpaseo/plugin/server";
import { setOutside } from "./outside.ts";

const WINDOWS_BIN = "Z:\\Work\\paseo\\resources\\bin\\paseo.cmd";

setOutside({
  paseoHome: process.env.PASEO_HOME?.trim() || path.join(os.homedir(), ".paseo"),
  usualPluginDir: "Z:\\Work\\Project\\paseo-model-router",
  gameRepo: "Z:\\Work\\Project\\Project_Pictureless",
  usageRecorder: "Z:\\Work\\tools\\usage-ledger\\record.py",
  /** Looked for at each use: an update of Paseo takes the file away for a while. */
  get paseoBin() {
    return process.env.PASEO_BIN?.trim() || (process.platform === "win32" && existsSync(WINDOWS_BIN) ? WINDOWS_BIN : "paseo");
  },
  run: execCommand,
});
