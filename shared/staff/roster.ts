// What the user wrote about the employees.

import { z } from "zod";

export const PORTRAIT_PATTERN = /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/]+=*$/;

/** Square picture as a data URL, scaled down before saving (client/web/portrait-file.ts). */
const PortraitSchema = z.string().max(400_000).regex(PORTRAIT_PATTERN).nullable().default(null);

export const StaffMemberSchema = z.object({
  /** Empty = not named yet; the line name is shown instead. */
  nickname: z.string().trim().max(24).default(""),
  /** Undefined = the draft in DEFAULT_SPECIALTY. */
  specialty: z.string().trim().max(80).optional(),
  /** The usual picture stands in for any missing state picture. */
  portrait: PortraitSchema,
  restingPortrait: PortraitSchema,
  busyPortrait: PortraitSchema,
  urgentPortrait: PortraitSchema,
  inactivePortrait: PortraitSchema,
});
export type StaffMember = z.infer<typeof StaffMemberSchema>;

export const ROSTER_VERSION = 1;

export const RosterSchema = z.object({
  staff: z.record(z.string().min(1), StaffMemberSchema).default({}),
});
export type Roster = z.infer<typeof RosterSchema>;

export const EMPTY_ROSTER: Roster = RosterSchema.parse({});
