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
  get opencodeBin() {
    if (process.platform !== "win32") return "opencode";
    // The binary itself, so that a timeout ends OpenCode, even with npm's Windows shim.
    const npmExe = process.env.APPDATA && path.join(process.env.APPDATA, "npm/node_modules/@opencode/cli/bin/opencode.exe");
    return npmExe && existsSync(npmExe) ? npmExe : "opencode.exe";
  },
  /** Not what runs this: in the daemon that is Paseo's program, which opens the app when a session's process starts it. */
  get nodeBin() {
    const name = process.platform === "win32" ? "node.exe" : "node";
    const found = (process.env.PATH ?? "").split(path.delimiter).map((folder) => path.join(folder, name)).find((file) => path.isAbsolute(file) && existsSync(file));
    if (!found) throw new Error("node is not on the PATH");
    return found;
  },
  env: process.env,
  run: execCommand,
});
