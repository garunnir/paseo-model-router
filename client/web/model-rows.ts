// Hides rows of the chat's model list.

import { Platform } from "react-native";
import type { DomDocument } from "./dom.ts";
import { MODEL_BUTTON, testId, TOOLBAR } from "./paseo-page.ts";

declare const document: DomDocument;

export const PICKER_STYLE_ID = "model-router-picker-models";

/**
 * The profile editor and the schedule form open the same list as the chat, in the same overlay with the same test IDs. Only their
 * button tells them apart: while a model button outside a composer is on screen, nothing is hidden.
 */
const CHAT_ONLY = `:root:not(:has(${MODEL_BUTTON}:not(${TOOLBAR} ${MODEL_BUTTON})))`;

/**
 * Hides every other model of the providers in `profiles` from the chat's model list: the "All models" fold, the rows in it and
 * search hits. Null shows everything.
 */
export function limitModelRows(profiles: readonly { provider: string; model: string | null }[] | null): void {
  if (Platform.OS !== "web") return;
  const models = (profiles ?? []).flatMap(({ provider, model }) => (model ? [{ provider, model }] : []));
  const css = [...new Set(models.map((m) => m.provider))].map((provider) => {
    const kept = models.filter((m) => m.provider === provider).map((m) => `:not(${testId(`model-row-${provider}-${m.model}`)})`);
    return `${CHAT_ONLY} :is(${testId(`model-fold-${provider}`)}, [data-testid^="model-row-${provider}-"]${kept.join("")}) { display: none !important; }`;
  }).join("\n");
  const present = document.getElementById(PICKER_STYLE_ID);
  if ((present?.textContent ?? "") === css) return;
  present?.remove();
  if (!css) return;
  const style = document.createElement("style");
  style.id = PICKER_STYLE_ID;
  style.textContent = css;
  document.head.appendChild(style);
}
