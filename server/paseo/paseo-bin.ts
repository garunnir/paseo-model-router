import { existsSync } from "node:fs";

const WINDOWS_BIN = "Z:\\Work\\paseo\\resources\\bin\\paseo.cmd";

export function resolvePaseoBin(): string {
  const named = process.env.PASEO_BIN?.trim();
  if (named) return named;
  return process.platform === "win32" && existsSync(WINDOWS_BIN) ? WINDOWS_BIN : "paseo";
}
