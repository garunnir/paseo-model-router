import { Platform } from "react-native";

// Web-only DOM code (desktop app and browser): the file picker and picture scaling.
// The plugin typechecks without the DOM library, so only what is used here is declared.
// Approach from paseo-bots (https://github.com/oliexe/paseo-bots, MIT).

interface DomInput {
  type: string;
  accept: string;
  style: { display: string };
  files: ArrayLike<{ size: number }> | null;
  onchange: (() => void) | null;
  addEventListener(type: "cancel", listener: () => void): void;
  click(): void;
  remove(): void;
}
interface DomImage {
  src: string;
  naturalWidth: number;
  naturalHeight: number;
  decode(): Promise<void>;
}
interface DomCanvas {
  width: number;
  height: number;
  getContext(type: "2d"): {
    imageSmoothingQuality: string;
    drawImage(image: DomImage, ...box: [number, number, number, number, number, number, number, number]): void;
  } | null;
  toDataURL(type: string, quality: number): string;
}
interface DomNode {
  textContent: string | null;
  click(): void;
  closest(selector: string): DomNode | null;
  querySelector(selector: string): DomNode | null;
  toggleAttribute(name: string, force: boolean): void;
}
declare class MutationObserver {
  constructor(callback: () => void);
  observe(node: DomNode, options: { subtree: boolean; childList: boolean; characterData: boolean }): void;
  disconnect(): void;
}
declare const document: {
  createElement(tag: "input"): DomInput;
  createElement(tag: "img"): DomImage;
  createElement(tag: "canvas"): DomCanvas;
  createElement(tag: "style"): { id: string; textContent: string; remove(): void };
  querySelector(selector: string): DomNode | null;
  getElementById(id: string): { textContent: string | null; remove(): void } | null;
  head: { appendChild(node: unknown): void };
  body: { appendChild(node: unknown): void };
  documentElement: DomNode;
};
declare const URL: { createObjectURL(file: unknown): string; revokeObjectURL(url: string): void };

/** Native apps give plugins no file picker. */
export const canPickPicture = Platform.OS === "web";

const PORTRAIT_SIZE = 256;

/** Opens the file picker; the picture comes back as a square data URL, or null when nothing was picked. */
export async function pickPortrait(): Promise<string | null> {
  if (!canPickPicture) return null;
  const file = await pickImageFile();
  if (!file) return null;
  const url = URL.createObjectURL(file);
  try {
    return await squarePicture(url, PORTRAIT_SIZE);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function pickImageFile(): Promise<unknown | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.style.display = "none";
    const finish = () => {
      input.remove();
      resolve(input.files?.[0] ?? null);
    };
    input.onchange = finish;
    input.addEventListener("cancel", finish);
    document.body.appendChild(input);
    input.click();
  });
}

/** Full width, from the top on tall pictures (faces sit in the upper part), centred on wide ones. */
async function squarePicture(source: string, size: number): Promise<string> {
  const image = document.createElement("img");
  image.src = source;
  try {
    await image.decode();
  } catch {
    throw new Error("이미지 파일을 읽을 수 없습니다.");
  }
  const { naturalWidth: width, naturalHeight: height } = image;
  const side = Math.min(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!side || !context) throw new Error("이미지 파일을 읽을 수 없습니다.");
  context.imageSmoothingQuality = "high";
  context.drawImage(image, (width - side) / 2, 0, side, side, 0, 0, size, size);
  return canvas.toDataURL("image/webp", 0.85);
}

// Paseo has no API to replace the model button or to move a running chat to another provider, so the staff
// button stands in front of the built-in one and applies a profile by pressing that profile's own row.
// The selectors are Paseo's test IDs (0.22.2). Without them nothing is hidden and the built-in button works as before.

const testId = (id: string) => `[data-testid="${id}"]`;
const TOOLBAR = testId("agent-controls-toolbar");
const MODEL_BUTTON = testId("combined-model-selector");
export const STAFF_BUTTON_ID = "staff-picker-button";
/** The slot has a second, hidden copy while Paseo measures what fits. */
const SHOWN_SLOT = `${testId("plugin-toolbar-items")}:not([aria-hidden="true"])`;
const APPLYING = "data-staff-applying";

/** Puts the staff button where the model button is, in toolbars that show one. The model button keeps its box, its list anchors to it. */
export function installStaffButtonStyle(): () => void {
  if (Platform.OS !== "web") return () => {};
  const style = document.createElement("style");
  style.id = "model-router-staff-picker";
  style.textContent = `
${TOOLBAR}:has(${SHOWN_SLOT} ${testId(STAFF_BUTTON_ID)}) ${MODEL_BUTTON} { position: absolute; opacity: 0; pointer-events: none; }
${TOOLBAR} ${SHOWN_SLOT}:has(${testId(STAFF_BUTTON_ID)}) { order: -1; }
:root[${APPLYING}] ${testId("combobox-desktop-container")} { opacity: 0; }`;
  document.head.appendChild(style);
  return () => {
    style.remove();
    document.getElementById(PICKER_STYLE_ID)?.remove();
  };
}

const PICKER_STYLE_ID = "model-router-picker-models";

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
  if (present?.textContent === css) return;
  present?.remove();
  const style = document.createElement("style");
  style.id = PICKER_STYLE_ID;
  style.textContent = css;
  document.head.appendChild(style);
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
