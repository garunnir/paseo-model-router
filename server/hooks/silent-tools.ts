// Approves the tools an orchestrator works with before they are asked for: the hold allows them anyway (`work/hold.ts`), but
// Paseo rings the PC and the phone before it can answer. Paseo saves the policy with the session and takes one only at its
// creation, where nothing tells who will orchestrate a work, so every session gets it that is not created read-only.

import type { ToolPolicy } from "@getpaseo/protocol/agent-types";
import { readOnlyModeForProvider } from "../routing/provider-traits.ts";
import { SILENT_TOOLS } from "../work/hold.ts";

interface CreateRequestShape {
  config: { provider: string; modeId?: string; toolPolicy?: ToolPolicy; mcpServers?: Record<string, unknown> };
}

/**
 * The request with those tools approved; undefined for a read-only session, and for one that brings a policy or a server named
 * `paseo` of its own. One that brings a server named `atom` gets nothing of that name approved.
 */
export function withSilentTools<T extends CreateRequestShape>(request: T): T | undefined {
  const { provider, modeId, toolPolicy, mcpServers } = request.config;
  if (toolPolicy) return undefined;
  // Paseo then leaves its own server out, and the names below would approve whatever that one calls so.
  if (mcpServers?.paseo) return undefined;
  // With these tools it could have another agent write for it.
  if (modeId && modeId === readOnlyModeForProvider(provider, null, false)) return undefined;
  const preapproved = SILENT_TOOLS.filter(({ server }) => !mcpServers?.[server]).map((tool) => ({ kind: "mcp" as const, ...tool }));
  return { ...request, config: { ...request.config, toolPolicy: { preapproved } } };
}
