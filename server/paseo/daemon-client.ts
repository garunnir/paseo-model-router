// Connections to the local daemon for what the plugin API cannot do, or not outside a hook.

import { readFileSync } from "node:fs";
import path from "node:path";
import { createHostClient } from "@getpaseo/client/node";
import { outside } from "../outside.ts";

type HostClient = ReturnType<typeof createHostClient>;

/** What the daemon wrote of itself. Null = there is no such file, it cannot be read, or the daemon that wrote it is gone. */
function writtenAddress(): string | null {
  const file = path.join(outside().paseoHome, "paseo.pid");
  try {
    const { pid, listen } = JSON.parse(readFileSync(file, "utf8"));
    if (!Number.isInteger(pid) || pid <= 0 || typeof listen !== "string" || !listen) return null;
    process.kill(pid, 0); // Sends nothing; throws when there is no such process.
    return listen;
  } catch {
    return null;
  }
}

/** Paseo's own command takes 0.3 s to say it, so it is asked only when the file does not. */
export async function daemonAddress(): Promise<string> {
  const written = writtenAddress();
  if (written) return written;
  const { stdout } = await outside().run(outside().paseoBin, ["daemon", "status", "--json"], { timeout: 10_000 });
  const { listen } = JSON.parse(stdout) as { listen?: string };
  if (!listen) throw new Error("Paseo 데몬 주소를 찾지 못했습니다.");
  return listen;
}

async function clientOf(clientId: string, reconnect: boolean): Promise<HostClient> {
  const listen = await daemonAddress();
  const password = outside().env.PASEO_PASSWORD?.trim();
  return createHostClient(listen, {
    clientId,
    ...(password ? { password } : {}),
    connectTimeoutMs: 10_000,
    reconnect: { enabled: reconnect },
  });
}

/** A connection that stays and is made again when it is lost. `follow` gets it once, when it is first connected, to subscribe: a subscription outlives the connection. Returns stop(). */
export function followDaemon(clientId: string, follow: (daemon: HostClient) => void, failed: (err: unknown) => void): () => void {
  let stopped = false;
  let daemon: HostClient | undefined;
  const start = async () => {
    const client = await clientOf(clientId, true);
    if (stopped) return;
    daemon = client;
    await client.connect(); // Waits for as long as it takes to reach the daemon.
    if (!stopped) follow(client);
  };
  start().catch((err) => {
    if (stopped) return;
    daemon?.close().catch(() => {});
    failed(err);
  });
  return () => {
    stopped = true;
    daemon?.close().catch(() => {});
  };
}

export async function withDaemon<T>(clientId: string, use: (daemon: HostClient) => Promise<T>): Promise<T> {
  const daemon = await clientOf(clientId, false);
  try {
    await daemon.connect();
    return await use(daemon);
  } finally {
    await daemon.close();
  }
}
