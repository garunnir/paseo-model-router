// What differs between providers when work is handed out: modes and model families.

/** `fallback` = the profile's own mode, for a provider that cannot be held to reading: the asker is warned then. */
export function readOnlyModeForProvider(provider: string, fallback: string | null, unattended: boolean): string | null {
  switch (provider.toLowerCase()) {
    case "claude":
      return "plan";
    case "antigravity":
      // Its plan mode does not refuse a write, it asks whoever created the session. Nobody answers an unattended one, which
      // would wait: the session queue's advisor asks with `--read-only --unattended` and uses the mode as it comes
      // (Project_Pictureless, Tools/session-queue/src/runner/model-router.ts).
      return unattended ? fallback : "plan";
    default:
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
