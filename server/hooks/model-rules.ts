// Per-model documents: rules/<model>.md is appended to a session's system prompt only when that session runs the model.
// Text for every agent stays in ~/.paseo/config.json (daemon.appendSystemPrompt).

import { readFile } from "node:fs/promises";
import path from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";

/** Absolute because the daemon evaluates the plugin as a bundle. Read on every open, so an edit needs no plugin reload. */
export const RULES_DIR = "Z:\\Work\\Project\\paseo-model-router\\rules";

/** Model chosen at creation: the open hook gets no model, and a new agent has no stored record yet. */
export const CREATED_MODEL_KEY = "model-router.createdModel";

export interface OpeningAgent {
  provider: string;
  reason: "create" | "resume" | "refresh" | "import";
  metadata?: Readonly<Record<string, unknown>>;
}

/**
 * The model a session opens with, or null when it cannot be known.
 * `stored.model` is the configured model; runtimeInfo.model is never used (Paseo reports claude-opus-5-6 as claude-opus-5 there).
 */
export function openingModel(
  request: OpeningAgent,
  stored: { provider: string; model?: string | null } | null,
): string | null {
  // During a provider switch the record still names the old provider and its model.
  if (stored) return stored.provider === request.provider ? (stored.model ?? null) : null;
  const created = request.reason === "create" ? request.metadata?.[CREATED_MODEL_KEY] : null;
  return typeof created === "string" ? created : null;
}

/** "anthropic/claude-opus-5-6" (OpenCode) and "claude-opus-5-6" (Claude, Antigravity) are one model, one document. */
export function rulesFileName(model: string): string | null {
  const id = model.slice(model.lastIndexOf("/") + 1).toLowerCase();
  return /^[a-z0-9][a-z0-9._-]*$/.test(id) ? `${id}.md` : null;
}

/** The model's document, or null when it has none. */
export async function readModelRules(model: string | null, dir: string = RULES_DIR): Promise<string | null> {
  const file = model ? rulesFileName(model) : null;
  if (!file) return null;
  try {
    return (await readFile(path.join(dir, file), "utf8")).trim() || null;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** Goes to every session of a model, queue workers and background helpers included. */
export function addModelRules(server: PluginServerContext): () => void {
  return server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    if (request.purpose === "history") return;
    try {
      const stored = (await paseo.agents.ref(request.agentId).refresh())?.agent ?? null;
      const rules = await readModelRules(openingModel(request, stored));
      if (!rules) return;
      return { ...request, appendSystemPrompt: [...(request.appendSystemPrompt ?? []), rules] };
    } catch (err) {
      // A throw here would stop the session from opening.
      console.error("[model-router] model rules skipped:", err);
      return;
    }
  });
}
