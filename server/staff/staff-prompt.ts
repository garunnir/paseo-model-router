import type { Roster } from "../../shared/staff/roster.ts";
import { staffCard } from "../../shared/staff/staff-card.ts";

/** That nicknames exist, for the system prompt; which ones, `pick_model` knows. Null while the user has named nobody. Names only, no persona. */
export function staffPrompt(roster: Roster): string | null {
  if (!Object.keys(roster.staff).some((key) => staffCard(roster, key).nickname)) return null;
  return "Staff nicknames the user gave to models: `pick_model` knows them. When the user assigns work to someone by a name, call it with `staff` set to that name. Model staff nicknames are routing labels only: do not invent a persona from a model's staff nickname.";
}
