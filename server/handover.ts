/**
 * Helpers for mid-session handover (Paseo keeps a running agent's provider fixed, so moving to
 * another quota pool creates a new agent in the same workspace and hands over recent context).
 */

interface TimelineMessage {
  type: "user_message" | "assistant_message";
  text: string;
}

function asMessage(value: unknown): TimelineMessage | null {
  if (!value || typeof value !== "object") return null;
  const obj = value as Record<string, unknown>;
  const candidate = (obj.item && typeof obj.item === "object" ? obj.item : obj) as Record<string, unknown>;
  if (
    (candidate.type === "user_message" || candidate.type === "assistant_message") &&
    typeof candidate.text === "string" &&
    candidate.text.trim().length > 0
  ) {
    return { type: candidate.type, text: candidate.text };
  }
  return null;
}

/** Last user request and last assistant reply from a timeline page (entry shape read defensively). */
export function lastExchange(entries: readonly unknown[]): { user: string | null; assistant: string | null } {
  let user: string | null = null;
  let assistant: string | null = null;
  for (let i = entries.length - 1; i >= 0 && (user === null || assistant === null); i -= 1) {
    const msg = asMessage(entries[i]);
    if (!msg) continue;
    if (msg.type === "user_message" && user === null) user = msg.text;
    if (msg.type === "assistant_message" && assistant === null) assistant = msg.text;
  }
  return { user, assistant };
}

function clipHead(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max)}…`;
}

function clipTail(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : `…${t.slice(t.length - max)}`;
}

/** Fence using more tildes than any tilde run inside `body`, so embedded ``` blocks stay intact. */
function fenceBlock(body: string): string {
  const runs = body.match(/~+/g);
  const len = Math.max(4, ...(runs ? runs.map((r) => r.length + 1) : [4]));
  const fence = "~".repeat(len);
  return `${fence}\n${body}\n${fence}`;
}

/** Strip any prior ` → ...` suffix so chained handovers stay readable. */
export function handoverTitle(currentTitle: string | null | undefined, targetName: string): string {
  const base = (currentTitle ?? "").replace(/\s*→\s*[^→]+$/, "").trim();
  return base ? `${base} → ${targetName}` : `Handover → ${targetName}`;
}

export function buildHandoverPrompt(input: {
  fromAgentId: string;
  fromLabel: string;
  reason: string;
  lastUser: string | null;
  lastAssistant: string | null;
}): string {
  const lines = [
    `Model Router handover: the previous agent (${input.fromLabel}, id ${input.fromAgentId}) hit its quota floor (${input.reason}), so you are continuing its session on a model with quota left.`,
    `Before acting, read its recent history with \`paseo agent logs ${input.fromAgentId}\` (or the Paseo MCP get_agent_activity tool) and check the working tree (git status) so you do not redo finished work.`,
  ];
  if (input.lastUser) {
    lines.push("", "Last user request (verbatim):", fenceBlock(clipHead(input.lastUser, 2000)));
  }
  if (input.lastAssistant) {
    lines.push("", "Previous agent's last reply (tail):", fenceBlock(clipTail(input.lastAssistant, 2000)));
  }
  lines.push(
    "",
    "Then continue where it left off. If the next step is unclear, summarize the state in 3 lines and ask the user. Reply to the user in the language they used.",
  );
  return lines.join("\n");
}
