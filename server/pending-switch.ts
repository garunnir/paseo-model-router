// The model a chat is being moved to. While Paseo moves a chat to another provider it opens the new session, and neither
// the open request nor the chat's record names the new model: who asks for the move says it here, the open hook takes it.
// Moves the user makes in Paseo's own model list do not pass through here.

const expected = new Map<string, { provider: string; model: string }>();

/** Before the daemon is asked. Without a model there is nothing to say, and what an earlier move said no longer holds. */
export function expectSwitch(agentId: string, provider: string, model: string | null | undefined): void {
  if (model) expected.set(agentId, { provider, model });
  else expected.delete(agentId);
}

/** The move will not open a session. */
export const forgetSwitch = (agentId: string): void => void expected.delete(agentId);

/** The model of the move that opens this session, once; null when none to this provider is expected. */
export function takeSwitch(agentId: string, provider: string): string | null {
  const move = expected.get(agentId);
  if (move?.provider !== provider) return null;
  expected.delete(agentId);
  return move.model;
}
