// Per-model documents: rules/<model>.md is appended to a session's system prompt only when that session runs the model.
// Text for every agent stays in ~/.paseo/config.json (daemon.appendSystemPrompt).

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { SessionPart } from "./session-parts.ts";

const RULES = "rules";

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
  // During a provider switch the record still names the old provider and its model; the new one: `pending-switch.ts`.
  if (stored) return stored.provider === request.provider ? (stored.model ?? null) : null;
  const created = request.reason === "create" ? request.metadata?.[CREATED_MODEL_KEY] : null;
  return typeof created === "string" ? created : null;
}

/** "anthropic/claude-opus-5-6" (OpenCode) and "claude-opus-5-6" (Claude, Antigravity) are one model, one document. */
export function rulesFileName(model: string): string | null {
  const id = model.slice(model.lastIndexOf("/") + 1).toLowerCase();
  return /^[a-z0-9][a-z0-9._-]*$/.test(id) ? `${id}.md` : null;
}

/** The model's document as a piece of what a session is given; none when it has none. Read on every open, so an edit needs no plugin reload. */
export async function modelRules(model: string, pluginDir: string): Promise<SessionPart[]> {
  const file = rulesFileName(model);
  if (!file) return [];
  try {
    const text = (await readFile(path.join(pluginDir, RULES, file), "utf8")).trim();
    return text ? [{ id: `${RULES}/${file}`, title: "모델 규칙", source: `${RULES}/${file}`, text, when: { model: path.parse(file).name } }] : [];
  } catch (err) {
    // A throw here would stop the session from opening.
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.error("[model-router] model rules skipped:", err);
    return [];
  }
}

/** Every model that has a document. */
export async function modelsWithRules(pluginDir: string): Promise<string[]> {
  // Git keeps no empty folder: without a document there is none.
  const files = await readdir(path.join(pluginDir, RULES)).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return [];
    throw err;
  });
  return files.filter((file) => file.endsWith(".md")).sort().map((file) => path.parse(file).name);
}
