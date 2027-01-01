// A quota pool is what runs out together: one per provider, except Antigravity (3p vs Gemini) and OpenCode Go (`opencode-go/*`).

import type { NormalizedUsageWindow } from "./usage.ts";

/** Listed even when Paseo reports nothing about them. */
export const BUILTIN_PROVIDERS: readonly string[] = ["antigravity", "claude", "codex", "opencode"];

export interface QuotaPoolDescriptor {
  key: string;
  provider: string;
  label: string;
}

/** OpenCode Go subscription models share Paseo's `opencode-go` usage source; other OpenCode models do not. */
export function isOpenCodeGoModel(model?: string | null): boolean {
  return /^opencode-go\//i.test((model ?? "").trim());
}

export function quotaPoolKey(provider: string, model?: string | null): string {
  const prov = provider.toLowerCase();
  if (prov === "antigravity") {
    return /gemini/i.test(model ?? "") ? "antigravity:gemini" : "antigravity:3p";
  }
  if (prov === "opencode" && isOpenCodeGoModel(model)) {
    return "opencode-go";
  }
  return prov;
}

export function listQuotaPools(
  knownProviders: readonly string[],
  configuredPools?: Readonly<Record<string, unknown>>,
): QuotaPoolDescriptor[] {
  const pools: QuotaPoolDescriptor[] = [];
  const seen = new Set<string>();

  for (const rawProv of knownProviders) {
    const prov = rawProv.toLowerCase();
    if (prov === "antigravity") {
      if (!seen.has("antigravity:3p")) {
        seen.add("antigravity:3p");
        pools.push({
          key: "antigravity:3p",
          provider: "antigravity",
          label: "antigravity (Claude · GPT)",
        });
      }
      if (!seen.has("antigravity:gemini")) {
        seen.add("antigravity:gemini");
        pools.push({
          key: "antigravity:gemini",
          provider: "antigravity",
          label: "antigravity (Gemini)",
        });
      }
    } else if (prov === "opencode") {
      if (!seen.has("opencode-go")) {
        seen.add("opencode-go");
        pools.push({
          key: "opencode-go",
          provider: "opencode",
          label: "OpenCode Go",
        });
      }
      if (!seen.has("opencode")) {
        seen.add("opencode");
        pools.push({ key: "opencode", provider: rawProv, label: rawProv });
      }
    } else if (prov === "opencode-go") {
      if (!seen.has("opencode-go")) {
        seen.add("opencode-go");
        pools.push({
          key: "opencode-go",
          provider: "opencode",
          label: "OpenCode Go",
        });
      }
    } else if (!seen.has(prov)) {
      seen.add(prov);
      pools.push({ key: prov, provider: rawProv, label: rawProv });
    }
  }

  for (const key of Object.keys(configuredPools ?? {})) {
    const normalized = key.toLowerCase();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    const provider = normalized === "opencode-go" ? "opencode" : normalized.split(":")[0] || normalized;
    pools.push({ key: normalized, provider, label: normalized === "opencode-go" ? "OpenCode Go" : normalized });
  }

  return pools;
}

/** The windows that limit this pool, for one model where the provider also limits models apart. */
export function selectWindowsForPool(
  poolKey: string,
  windows: readonly NormalizedUsageWindow[],
  model?: string | null,
): NormalizedUsageWindow[] {
  const pool = poolKey.toLowerCase();

  if (pool === "antigravity:gemini") {
    return windows.filter((w) => {
      const id = w.id.toLowerCase();
      const label = w.label.toLowerCase();
      return id.startsWith("gemini-") || id === "gemini" || label.includes("gemini");
    });
  }

  if (pool === "antigravity:3p") {
    return windows.filter((w) => {
      const id = w.id.toLowerCase();
      const label = w.label.toLowerCase();
      return (
        id.startsWith("3p-") ||
        id === "3p" ||
        label.includes("claude") ||
        label.includes("gpt")
      );
    });
  }

  if (pool === "claude") {
    const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    // One per model family that Claude limits apart, whichever it is. That of another family never limits this model.
    const familyOf = ({ id }: NormalizedUsageWindow) => /^weekly_model_(.+)$/i.exec(id)?.[1];
    const own = windows.filter((w) => words(model ?? "").includes(words(familyOf(w) ?? "")));
    const known = own.filter((w) => familyOf(w) || /^(?:five_hour|weekly)$/i.test(w.id));
    return known.length > 0 ? known : own;
  }

  return [...windows];
}
