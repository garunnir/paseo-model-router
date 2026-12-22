import type { PluginTheme } from "@getpaseo/plugin";

export const FONT_SMALL = 12;
export const FONT_BASE = 14;
export const CARD_PADDING = { paddingHorizontal: 14, paddingVertical: 12 } as const;

export const mutedText = (theme: PluginTheme) => ({ color: theme.colors.foregroundMuted, fontSize: FONT_SMALL }) as const;
export const divider = (theme: PluginTheme) => ({ borderBottomWidth: 1, borderBottomColor: theme.colors.border }) as const;

/** Red = at or below the floor (skipped), yellow = within 10 points of it. */
export function remainingColor(theme: PluginTheme, remaining: number | null, floor: number): string {
  if (remaining === null) return theme.colors.foregroundMuted;
  if (remaining <= floor) return theme.colors.statusDanger;
  return remaining <= floor + 10 ? theme.colors.statusWarning : theme.colors.statusSuccess;
}
