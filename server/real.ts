// The user's own machine. Importing this file points the code at it, so only what is meant to work there does: the plugin's
// entry, the CLI and `try-mode.ts`. `outside.test.ts` holds everything else to that.

import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execCommand } from "@getpaseo/plugin/server";
import { setOutside } from "./outside.ts";

setOutside({
  paseoHome: process.env.PASEO_HOME?.trim() || path.join(os.homedir(), ".paseo"),
  usualPluginDir: "Z:\\Work\\Project\\paseo-model-router",
  gameRepo: "Z:\\Work\\Project\\Project_Pictureless",
  usageRecorder: "Z:\\Work\\tools\\usage-ledger\\record.py",
  /** Looked for at each use: an update of Paseo takes the file away for a while. */
  get paseoBin() {
    return process.env.PASEO_BIN?.trim() || (process.platform === "win32" && [
        process.env.PASEO_CLI?.trim(),
        ...(process.env.PATH ?? "").split(path.delimiter).filter(Boolean).map(dir => path.join(dir, "paseo.cmd")),
        process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs/Paseo/resources/bin/paseo.cmd"),
        process.env.ProgramFiles && path.join(process.env.ProgramFiles, "Paseo/resources/bin/paseo.cmd"),
      ].find(file => file && existsSync(file))) || "paseo";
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
