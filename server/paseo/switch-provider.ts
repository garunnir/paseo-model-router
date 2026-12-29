// Moves a running chat to another profile together with its next message, across providers too. The plugin API cannot do this,
// so the daemon is asked the way Paseo's own app asks it (approach from paseo-bots, MIT).

import type { PaseoApi } from "@getpaseo/client";
import type { output } from "zod";
import type { sendToStaffRpc } from "../../shared/contracts.ts";
import type { RouterProfile } from "../../shared/route.ts";
import { pendingSwitches } from "../pending-switch.ts";
import { withDaemon } from "./daemon-client.ts";

type SendResult = output<typeof sendToStaffRpc.output>;

/**
 * Switches directly first: only then does the daemon report a provider that cannot start. It refuses that while a turn
 * runs; the message then waits in the daemon's queue (`queued`) and the turn is left to finish.
 */
export async function sendWithProfile({ paseo, agentId, profile, text, messageId }: {
  paseo: PaseoApi;
  agentId: string;
  profile: Omit<RouterProfile, "id" | "name">;
  text: string;
  messageId: string;
}, connect: typeof withDaemon = withDaemon): Promise<SendResult> {
  return connect("model-router-switch", async (daemon) => {
    type SwitchInput = Parameters<typeof daemon.switchAgentProvider>[1];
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
    // Stays when an attempt throws, as the message may have arrived, and while it waits in the queue: the session opens later.
    const move = pendingSwitches.expect(agentId, profile.provider, profile.model);
    const cancel = async () => {
      move.cancel();
      await pendingSwitches.publish(paseo, agentId).catch(error => console.error("[model-router] clearing moves:", error));
    };
    try { await pendingSwitches.publish(paseo, agentId); }
    catch (error) { await cancel(); throw error; }
    const direct = await attempt(request, "sent");
    if (direct.status !== "refused") {
      await cancel();
      return direct;
    }
    // Read from the refusal itself: the daemon returns no agent record for chats outside a project.
    // It also remembers the refusal under the message's ID, so what follows needs another one.
    if (direct.error?.includes("is already using provider")) {
      await cancel();
      await daemon.applyAgentConfig(agentId, {
        ...(profile.model ? { modelId: profile.model } : {}),
        ...(profile.modeId ? { modeId: profile.modeId } : {}),
        ...(profile.thinkingOptionId ? { thinkingOptionId: profile.thinkingOptionId } : {}),
      });
      await daemon.sendAgentMessage(agentId, text, { messageId: `${messageId}-same` });
      return { status: "sent" };
    }
    const last = direct.error?.endsWith("is running")
      ? await attempt({ ...request, messageId: `${messageId}-queued`, activeTurnBehavior: "queue" }, "queued")
      : direct;
    if (last.status === "refused") await cancel();
    return last;
  });
}
