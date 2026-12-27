// A short connection to the local daemon for what the plugin API cannot do, or not outside a hook.

import { createHostClient } from "@getpaseo/client/node";
import { execCommand } from "@getpaseo/plugin/server";
import { resolvePaseoBin } from "./paseo-bin.ts";

type HostClient = ReturnType<typeof createHostClient>;

export async function withDaemon<T>(clientId: string, use: (daemon: HostClient) => Promise<T>): Promise<T> {
  const { stdout } = await execCommand(resolvePaseoBin(), ["daemon", "status", "--json"], { timeout: 10_000 });
  const { listen } = JSON.parse(stdout) as { listen?: string };
  if (!listen) throw new Error("Paseo 데몬 주소를 찾지 못했습니다.");
  const password = process.env.PASEO_PASSWORD?.trim();
  const daemon = createHostClient(listen, {
    clientId,
    ...(password ? { password } : {}),
    connectTimeoutMs: 10_000,
    reconnect: { enabled: false },
  });
  try {
    await daemon.connect();
    return await use(daemon);
  } finally {
    await daemon.close();
  }
}
