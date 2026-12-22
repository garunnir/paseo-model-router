import type { Roster } from "../../shared/staff/roster.ts";
import { staffCard } from "../../shared/staff/staff-card.ts";

/** Nicknames for the system prompt; null while the user has named nobody. Names only, no persona. */
export function staffPrompt(roster: Roster): string | null {
  const named = Object.keys(roster.staff)
    .map((key) => staffCard(roster, key))
    .filter((card) => card.nickname);
  if (named.length === 0) return null;
  const list = named.map((card) => `${card.nickname} = ${card.modelLabel}`).join(", ");
  return `Staff nicknames the user gave to models: ${list}. When the user assigns work to one of them, call \`pick_model\` with \`staff\` set to that nickname. Nicknames are labels only: do not adopt a persona.`;
}
