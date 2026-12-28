// The plugin typechecks without the DOM library, so the part of it used in this folder is declared here.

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
export interface DomNode {
  textContent: string | null;
  click(): void;
  closest(selector: string): DomNode | null;
  querySelector(selector: string): DomNode | null;
  querySelectorAll(selector: string): ArrayLike<DomNode>;
  readonly parentElement: DomNode | null;
  getClientRects(): ArrayLike<unknown>;
  matches(selector: string): boolean;
  toggleAttribute(name: string, force: boolean): void;
}
/** Declared again as `document` where it is used: an exported `declare const` would be imported at run time. */
export interface DomDocument {
  createElement(tag: "input"): DomInput;
  createElement(tag: "img"): DomImage;
  createElement(tag: "canvas"): DomCanvas;
  createElement(tag: "style"): { id: string; textContent: string; remove(): void };
  querySelector(selector: string): DomNode | null;
  getElementById(id: string): { textContent: string | null; remove(): void } | null;
  addEventListener?(type: string, listener: (event: { target?: unknown }) => void, capture?: boolean): void;
  removeEventListener?(type: string, listener: (event: { target?: unknown }) => void, capture?: boolean): void;
  head: { appendChild(node: unknown): void };
  readonly activeElement: DomNode | null;
  body: { appendChild(node: unknown): void };
  documentElement: DomNode;
}
