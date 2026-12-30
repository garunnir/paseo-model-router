// The word paseo-pas leaves on the resident assistant while it changes the model of that chat by itself, so that the two do
// not both move it. Without a word that still holds the router moves the chat like any other.

/** Metadata of the agent, `{ version, until }`. Written by paseo-pas (`rolloverClaim` in its `server/rollover/host-port.ts`), never here. */
export const ROLLOVER_CLAIM_KEY = "pas.rollover";
/** What a claim of this version promises: whoever wrote it leaves a spent or banned model after a turn, at a limit and while it waits. */
const ROLLOVER_CLAIM_VERSION = 1;

/** `until` ends the claim of a plugin that was switched off or never came back. */
export function movesByItself(session: { labels?: Readonly<Record<string, string>>; metadata?: Readonly<Record<string, unknown>> }, nowMs: number): boolean {
  const claim = session.metadata?.[ROLLOVER_CLAIM_KEY] as { version?: unknown; until?: unknown } | null | undefined;
  return session.labels?.pas === "main" && claim?.version === ROLLOVER_CLAIM_VERSION && typeof claim.until === "number" && claim.until > nowMs;
}
