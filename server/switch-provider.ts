// Moves a running chat to another provider together with its next message. The plugin API cannot do this,
// so the daemon is asked the way Paseo's own app asks it (approach from paseo-bots, MIT).

import { execCommand } from "@getpaseo/plugin/server";
import { createHostClient } from "@getpaseo/client/node";
import type { RouterProfile } from "../shared/settings.ts";
import { resolvePaseoBin } from "./daemon-state.ts";

/** Resolves once the daemon has taken the message. During a running turn it waits in the daemon's queue. */
export async function sendWithProfile(agentId: string, profile: RouterProfile, text: string): Promise<void> {
  const { stdout } = await execCommand(resolvePaseoBin(), ["daemon", "status", "--json"]);
  const { listen } = JSON.parse(stdout) as { listen?: string };
  if (!listen) throw new Error("Paseo 데몬 주소를 찾지 못했습니다.");
  const password = process.env.PASEO_PASSWORD?.trim();
  const daemon = createHostClient(listen, {
    clientId: "model-router-switch",
    ...(password ? { password } : {}),
    connectTimeoutMs: 10_000,
    reconnect: { enabled: false },
  });
  try {
    await daemon.connect();
    const canQueue = daemon.getLastServerInfoMessage()?.features?.nonAgentMessageQueue === true;
    await daemon.switchAgentProvider(agentId, {
      provider: profile.provider,
      model: profile.model,
      modeId: profile.modeId,
      thinkingOptionId: profile.thinkingOptionId,
      providerOptions: profile.options ?? {},
      text,
      // Without it a running turn would not be left to finish.
      ...(canQueue ? { activeTurnBehavior: "queue" as const } : {}),
    });
  } finally {
    await daemon.close();
  }
}
