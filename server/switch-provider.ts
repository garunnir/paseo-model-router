// Moves a running chat to another provider together with its next message. The plugin API cannot do this,
// so the daemon is asked the way Paseo's own app asks it (approach from paseo-bots, MIT).

import { execCommand } from "@getpaseo/plugin/server";
import { createHostClient } from "@getpaseo/client/node";
import type { output } from "zod";
import type { RouterProfile, sendToStaffRpc } from "../shared/settings.ts";
import { resolvePaseoBin } from "./daemon-state.ts";

type SendResult = output<typeof sendToStaffRpc.output>;

/**
 * Switches directly first: only then does the daemon report a provider that cannot start. It refuses that while a turn
 * runs; the message then waits in the daemon's queue (`queued`) and the turn is left to finish.
 */
export async function sendWithProfile({ agentId, profile, text, messageId }: {
  agentId: string;
  profile: RouterProfile;
  text: string;
  messageId: string;
}): Promise<SendResult> {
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
  type SwitchInput = Parameters<typeof daemon.switchAgentProvider>[1];
  try {
    await daemon.connect();
    const request: SwitchInput = {
      provider: profile.provider,
      model: profile.model,
      modeId: profile.modeId,
      thinkingOptionId: profile.thinkingOptionId,
      providerOptions: profile.options ?? {},
      text,
      messageId,
    };
    const attempt = async (input: SwitchInput, done: "sent" | "queued"): Promise<SendResult> => {
      try {
        await daemon.switchAgentProvider(agentId, input);
        return { status: done };
      } catch (err) {
        // The client throws this error only for the daemon's own refusal; anything else may still have arrived.
        if (!(err instanceof Error) || err.name !== "AgentProviderSwitchError") throw err;
        return { status: "refused", error: err.message };
      }
    };
    const direct = await attempt(request, "sent");
    // Read from the refusal itself: the daemon returns no agent record for chats outside a project.
    if (direct.status !== "refused" || !direct.error?.endsWith("is running")) return direct;
    // The daemon remembers the refusal under the message's ID, so the queued message needs its own.
    return await attempt({ ...request, messageId: `${messageId}-queued`, activeTurnBehavior: "queue" }, "queued");
  } finally {
    await daemon.close();
  }
}
