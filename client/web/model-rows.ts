// Hides rows of the chat's model list.

import { Platform } from "react-native";
import type { DomDocument, DomNode } from "./dom.ts";
import { MODEL_BUTTON, testId, TOOLBAR } from "./paseo-page.ts";

declare const document: DomDocument;

export const PICKER_STYLE_ID = "model-router-picker-models";
const CHAT_LIST_ATTR = "data-model-router-chat-list";

/**
 * The profile editor and the schedule form open the same list as the chat, in the same overlay with the same test IDs.
 * We track whether the last activated model button lives inside a composer toolbar via a root attribute instead of
 * `:root:not(:has(...))`, avoiding full-document `:has()` style invalidation on every workspace switch or DOM change.
 */
const CHAT_ONLY = `:root[${CHAT_LIST_ATTR}]`;

let listening = false;
const onTrigger = (event: { target?: unknown }) => {
  const target = event.target as Partial<DomNode> | null | undefined;
  if (!target || typeof target.closest !== "function") return;
  const button = target.closest(MODEL_BUTTON);
  if (!button) return;
  document.documentElement.toggleAttribute(CHAT_LIST_ATTR, Boolean(button.closest(TOOLBAR)));
};

function setTriggerListener(active: boolean): void {
  if (active === listening) return;
  if (active) {
    document.addEventListener?.("pointerdown", onTrigger, true);
    document.addEventListener?.("click", onTrigger, true);
    document.addEventListener?.("keydown", onTrigger, true);
    listening = true;
  } else {
    document.removeEventListener?.("pointerdown", onTrigger, true);
    document.removeEventListener?.("click", onTrigger, true);
    document.removeEventListener?.("keydown", onTrigger, true);
    document.documentElement.toggleAttribute(CHAT_LIST_ATTR, false);
    listening = false;
  }
}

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
  setTriggerListener(Boolean(css));
  const present = document.getElementById(PICKER_STYLE_ID);
  if ((present?.textContent ?? "") === css) return;
  present?.remove();
  if (!css) return;
  const style = document.createElement("style");
  style.id = PICKER_STYLE_ID;
  style.textContent = css;
  document.head.appendChild(style);
}
