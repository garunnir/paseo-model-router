// Paseo has no API to replace the model button or to move a running chat to another provider, so the staff
// button stands in front of the built-in one and applies a profile by pressing that profile's own row.

import { Platform } from "react-native";
import type { DomDocument, DomNode } from "./dom.ts";
import { COMPOSER, MODE_BUTTON, MODEL_BUTTON, OPEN_LIST, STAGED_SWITCH, testId, TOOLBAR } from "./paseo-page.ts";

declare const document: DomDocument;
declare class MutationObserver {
  constructor(callback: () => void);
  observe(node: DomNode, options: { subtree: boolean; childList: boolean; characterData: boolean }): void;
  disconnect(): void;
}

export const STAFF_BUTTON_ID = "staff-picker-button";
/** The slot has a second, hidden copy while Paseo measures what fits. */
const SHOWN_SLOT = `${testId("plugin-toolbar-items")}:not([aria-hidden="true"])`;
const APPLYING = "data-staff-applying";

/**
 * Puts the staff button where the model button is, in toolbars that show one. The model button keeps its box, its list anchors to it.
 * The permission-mode button is not drawn there: an employee's profile sets the mode (user 2026-12-24 「허가모드 안쓰니까 가려줘도됨」).
 * Shift+Tab still changes the mode, and then nothing in the toolbar says so.
 */
export function installStaffButtonStyle(): () => void {
  if (Platform.OS !== "web") return () => {};
  const style = document.createElement("style");
  style.id = "model-router-staff-picker";
  style.textContent = `
${TOOLBAR}:has(${SHOWN_SLOT} ${testId(STAFF_BUTTON_ID)}) ${MODEL_BUTTON} { position: absolute; opacity: 0; pointer-events: none; }
${TOOLBAR}:has(${SHOWN_SLOT} ${testId(STAFF_BUTTON_ID)}) ${MODE_BUTTON} { display: none; }
${TOOLBAR} ${SHOWN_SLOT}:has(${testId(STAFF_BUTTON_ID)}) { order: -1; }
:root[${APPLYING}] ${OPEN_LIST} { opacity: 0; }`;
  document.head.appendChild(style);
  return () => style.remove();
}

async function appear(selector: string): Promise<DomNode> {
  for (let waited = 0; waited < 2000; waited += 25) {
    const node = document.querySelector(selector);
    if (node) return node;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Paseo 화면 구조가 바뀌어 직원을 바꾸지 못했습니다. 「기본 모델 목록」을 사용해 주세요.");
}

export const isInToolbar = (staffButton: unknown) => !!(staffButton as DomNode | null)?.closest(TOOLBAR);

/** Opens Paseo's own model list for the composer that holds `staffButton`. */
export function openModelList(staffButton: unknown): void {
  (staffButton as DomNode | null)?.closest(TOOLBAR)?.querySelector(MODEL_BUTTON)?.click();
}

/** Reports the model button's label, now and on change: only it knows a provider switch that waits for the next message. */
export function watchModelLabel(staffButton: unknown, onLabel: (label: string) => void): () => void {
  const toolbar = (staffButton as DomNode | null)?.closest(TOOLBAR);
  if (!toolbar) return () => {};
  const report = () => onLabel(toolbar.querySelector(MODEL_BUTTON)?.textContent ?? "");
  const observer = new MutationObserver(report);
  observer.observe(toolbar, { subtree: true, childList: true, characterData: true });
  report();
  return () => observer.disconnect();
}

const EDITABLE = 'input, textarea, select, [contenteditable="true"]';

/**
 * Whether the plugin may press a profile's row in this composer unasked. staged = a pick already waits for the next message.
 * busy = not now: it is hidden (Paseo keeps other tabs, and a copy it measures by), a list is open, or the user types elsewhere.
 */
export function composerState(staffButton: unknown): { kind: "free"; focused: boolean } | { kind: "staged" } | { kind: "busy" } {
  const button = staffButton as DomNode | null;
  const composer = button?.closest(COMPOSER);
  if (!button || !composer || button.closest('[aria-hidden="true"]') || button.getClientRects().length === 0) return { kind: "busy" };
  // The banner is beside the text box, not in it: look in the largest part of the page that holds no other composer.
  let own = composer;
  while (own.parentElement && own.parentElement.querySelectorAll(COMPOSER).length === 1) own = own.parentElement;
  if (own.querySelector(STAGED_SWITCH)) return { kind: "staged" };
  const active = document.activeElement;
  const focused = active?.closest(COMPOSER) === composer;
  if (document.querySelector(OPEN_LIST) || (!focused && active?.matches(EDITABLE))) return { kind: "busy" };
  return { kind: "free", focused };
}

/** Applies an agent profile (provider, model, mode, thinking, options) the way Paseo's own list does. */
export async function applyProfile(staffButton: unknown, profileId: string): Promise<void> {
  document.documentElement.toggleAttribute(APPLYING, true);
  try {
    openModelList(staffButton);
    (await appear(testId("model-picker-rail-profiles"))).click();
    (await appear(testId(`model-profile-row-${profileId}`))).click();
  } finally {
    document.documentElement.toggleAttribute(APPLYING, false);
  }
}
