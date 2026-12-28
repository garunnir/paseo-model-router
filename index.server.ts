import type { PluginServerContext } from "@getpaseo/plugin/server";
import "./server/real.ts";
import { startBackgroundJobs } from "./server/background-jobs.ts";
import { startPlugin } from "./server/plugin.ts";

export default function contribute(server: PluginServerContext) {
  const stops = [startPlugin(server), startBackgroundJobs()];
  return () => {
    for (const stop of stops) stop();
  };
}
