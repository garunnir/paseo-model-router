// One employee per model version, whatever the provider. Versions are apart because each gets its own model card in Atom.

/** "anthropic/claude-opus-5-5-fast" and "claude-opus-5-5" are both "claude-opus-5-5"; "gpt-6.3-astra" is "gpt-astra-6-3", "deepseek-v4.1-flash" is "deepseek-flash-4-1". */
export function staffKey(model: string | null | undefined): string | null {
  const id = (model ?? "").trim().toLowerCase();
  const [family, ...rest] = id.slice(id.lastIndexOf("/") + 1).split(/[-_:.\s[\]]+/).filter(Boolean);
  if (!family || family === "default") return null;
  const line = rest.find((token) => !/^v?\d/.test(token));
  // Six digits and more are a release date, not a version.
  const version = rest.map((token) => token.replace(/^v(?=\d)/, "")).filter((token) => /^\d{1,5}$/.test(token));
  return [family, ...(line ? [line] : []), ...version].join("-");
}

/** "claude-opus-5-6" is line "claude-opus", version [5, 6]. */
export function splitKey(key: string): { line: string; version: number[] } {
  const words = key.split("-");
  const start = words.findIndex((word) => /^\d+$/.test(word));
  return start < 0
    ? { line: key, version: [] }
    : { line: words.slice(0, start).join("-"), version: words.slice(start).map(Number) };
}

export const lineWord = (line: string) => line.slice(line.indexOf("-") + 1);
