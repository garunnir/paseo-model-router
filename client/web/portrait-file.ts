// Web only: the file picker and picture scaling. Approach from paseo-bots (https://github.com/oliexe/paseo-bots, MIT).

import { Platform } from "react-native";
import type { DomDocument } from "./dom.ts";

declare const document: DomDocument;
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
