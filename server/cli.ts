// The command the session queue runs: `cli-answer.ts` on the user's machine.

import "./real.ts";
import { cliAnswer } from "./cli-answer.ts";

const { stdout, exitCode } = await cliAnswer(process.argv.slice(2));
process.stdout.write(stdout);
process.exitCode = exitCode;
