// Starts the program named after it with its arguments as they are: `node exec-wrap.mjs <program> [arguments]`. A launch wrap
// that changes nothing, which `server/work/seal.ts` needs to give a sealed OpenCode session a server of its own. Paseo's own
// `spawnProcess` finds the program: only a `.cmd` or `.bat` goes through cmd.exe, with its arguments quoted for it.

import { spawnProcess } from "@getpaseo/plugin/server";

const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("exec-wrap: no program is named");
const child = spawnProcess(command, args, { stdio: "inherit" });
child.once("error", (err) => {
  console.error(`exec-wrap: ${err.message}`);
  process.exit(127);
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
child.once("exit", (code) => process.exit(code ?? 1));
