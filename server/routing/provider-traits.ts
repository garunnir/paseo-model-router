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
      // OpenCode too. Tried 2026-12-31, OpenCode v2.6.6: its `plan` agent denies `write`/`edit` outside `~/.opencode/plan/*`,
      // but starts with `{ action: "*", resource: "*", effect: "allow" }` and executes mutating `shell` commands without asking
      // even when `auto_accept` / `--auto` is off: no shell write barrier, so the warning stays.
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

const KNOWN_FAMILIES: readonly [string, RegExp][] = [
  ["claude", /(?:^|[^a-z])(?:claude|opus|sonnet|fable|haiku)(?:$|[^a-z])/],
  ["gemini", /(?:^|[^a-z])(?:gemini|neon|carbon)(?:$|[^a-z])/],
  ["openai", /(?:^|[^a-z])(?:gpt|codex|luna)(?:$|[^a-z])/],
  ["deepseek", /(?:^|[^a-z])deepseek(?:$|[^a-z])/],
  ["glm", /(?:^|[^a-z])(?:chat)?glm(?:$|[^a-z])/],
  ["kimi", /(?:^|[^a-z])(?:kimi|moonshot)(?:$|[^a-z])/],
  ["qwen", /(?:^|[^a-z])(?:qwen|qwq)(?:$|[^a-z])/],
  ["grok", /(?:^|[^a-z])grok(?:$|[^a-z])/],
  ["minimax", /(?:^|[^a-z])minimax(?:$|[^a-z])/],
  ["step", /(?:^|[^a-z])step(?:$|[^a-z])/],
  ["mimo", /(?:^|[^a-z])mimo(?:$|[^a-z])/],
  ["llama", /(?:^|[^a-z])llama(?:$|[^a-z])/],
  ["mistral", /(?:^|[^a-z])(?:mistral|mixtral|devstral|codestral)(?:$|[^a-z])/],
  ["nemotron", /(?:^|[^a-z])nemotron(?:$|[^a-z])/],
];

const GENERIC_SLUGS = new Set(["default", "auto", "model", "unknown"]);

function matchKnownFamily(text: string): string | null {
  for (const [family, pattern] of KNOWN_FAMILIES) {
    if (pattern.test(text)) return family;
  }
  return null;
}

/**
 * Underlying model company/family for cross-family review (`reviewOf`) and `diverse` selection.
 * Parses the leaf model slug first so nested slugs like `opencode/opencode-go/deepseek-v4.1-flash-fast`
 * and `opencode/opencode-go/grok-4.7` resolve to distinct families (`deepseek` vs `grok`).
 */
export function modelFamily(provider: string, model: string | null): string {
  const prov = provider.trim().toLowerCase();
  const rawModel = (model ?? "").trim().toLowerCase();
  const leaf = rawModel.split("/").filter(Boolean).pop() ?? "";
  if (leaf) {
    const fromLeaf = matchKnownFamily(leaf);
    if (fromLeaf) return fromLeaf;
  }
  const fromWhole = matchKnownFamily(`${prov}/${rawModel}`);
  if (fromWhole) return fromWhole;
  if (!prov) return "";
  if (prov === "opencode" && leaf) {
    const lead = /^[a-z]{2,}/.exec(leaf)?.[0];
    if (lead && !GENERIC_SLUGS.has(lead)) return `opencode:${lead}`;
  }
  return prov;
}
