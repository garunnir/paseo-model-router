// What differs between providers when work is handed out: modes and model families.

export function readOnlyModeForProvider(provider: string, fallback: string | null): string | null {
  switch (provider.toLowerCase()) {
    case "claude":
      return "plan";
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
