import { z } from "zod";

// Historical timeline snapshots only. Atom owns every live change.
export const MEMORY_ROW = { kind: "memory", version: 1 } as const;
export const MemoryRowSchema = z.object({
  text: z.string(),
  entry: z.object({ text: z.string() }).nullable(),
  removed: z.object({}).optional(),
});
export type MemoryRow = z.infer<typeof MemoryRowSchema>;
