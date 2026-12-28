import { watch } from "node:fs";
import { outside } from "../outside.ts";
import { CONFIG_NAME } from "./config-file.ts";

/** Reports a write of Paseo's config.json: Paseo has no event for a profile edit. The folder is watched, as a save may replace the file. */
export function watchConfig(onWrite: () => void): () => void {
  let settle: NodeJS.Timeout | undefined;
  const watcher = watch(outside().paseoHome, (_event, file) => {
    if (file !== CONFIG_NAME) return;
    clearTimeout(settle);
    settle = setTimeout(onWrite, 100); // One save is several events.
  });
  watcher.on("error", (err) => console.error("[model-router] config watch failed:", err));
  return () => {
    clearTimeout(settle);
    watcher.close();
  };
}
