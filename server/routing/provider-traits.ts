// What differs between providers when work is handed out: modes and model families.

/** `fallback` = the profile's own mode, for a provider that cannot be held to reading: the asker is warned then. */
export function readOnlyModeForProvider(provider: string, fallback: string | null, unattended: boolean): string | null {
  switch (provider.toLowerCase()) {
    case "claude":
      return "plan";
    case "antigravity":
      // Its plan mode does not refuse a write, it asks whoever created the session. For an unattended one the answer is always
      // no: the session queue, whose advisor asks with `--read-only --unattended`, denies every request by itself
      // (Project_Pictureless, Tools/session-queue/src/runner/session-paseo.ts). It would lose each command it has to ask about.
      return unattended ? fallback : "plan";
    default:
      // Codex too. Tried 2026-12-28, Paseo 0.22.4: it refuses `read-only` at creation; set later, a tool that starts a child `git`
      // waits for a person. `sandbox_mode: "read-only"` under `auto-review` runs unattended, but the auto-reviewer approved a
      // write: no barrier, so the warning stays.
      return fallback;
  }
}

export function unattendedModeForProvider(provider: string, fallback: string | null): string | null {
  switch (provider.toLowerCase()) {
    case "claude":
      return "auto";
    case "antigravity":
      return "full-access";
    case "opencode":
      return "build";
    case "codex":
      return "full-access";
    default:
      return fallback;
  }
}

export function modelFamily(provider: string, model: string | null): string {
  const hay = `${provider}/${model ?? ""}`.toLowerCase();
  if (hay.includes("claude") || hay.includes("opus") || hay.includes("sonnet") || hay.includes("fable") || hay.includes("haiku")) {
    return "claude";
  }
  if (hay.includes("gemini") || hay.includes("neon") || hay.includes("carbon")) {
    return "gemini";
  }
  if (hay.includes("gpt") || hay.includes("codex") || hay.includes("luna")) {
    return "openai";
  }
  return provider.toLowerCase();
}
