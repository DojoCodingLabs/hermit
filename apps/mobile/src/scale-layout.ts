/**
 * Pure responsive layout helpers for large system font scales (#22). Kept free of React Native imports so both screens
 * and Node tests can share the same scaling rules.
 */

export const STACKED_ROW_FONT_SCALE = 1.3;
export const DISPLAY_MAX_FONT_SCALE = 1.7;
export const NIGHT_TIME_BASE_MIN_WIDTH = 96;

/** Stacks trailing statuses / metadata under row titles once text scales to 130% or more. */
export function isStackedRow(fontScale: number): boolean {
  return fontScale >= STACKED_ROW_FONT_SCALE;
}

/**
 * Caps oversized display headers slightly at extreme font scales (such as 200%) so single long words like
 * "Recordatorios" fit inside the screen gutter without breaking off a single letter.
 */
export function displayTitleStyle(fontScale: number, baseSize: number, baseLine: number): { fontSize: number; lineHeight: number } | undefined {
  if (fontScale <= DISPLAY_MAX_FONT_SCALE) return undefined;
  const factor = DISPLAY_MAX_FONT_SCALE / fontScale;
  return {
    fontSize: Math.round(baseSize * factor * 10) / 10,
    lineHeight: Math.round(baseLine * factor * 10) / 10,
  };
}

/** Drops single-line ellipsis clamping on stacked titles so long names wrap onto a second line instead of cutting off. */
export function titleLineLimit(fontScale: number, lines: number | undefined): number | undefined {
  if (isStackedRow(fontScale) && lines === 1) return undefined;
  return lines;
}

/** Scales the Night shift time input minWidth with fontScale so HH:MM values stack before clipping. */
export function nightTimeMinWidth(fontScale: number): number {
  return Math.round(NIGHT_TIME_BASE_MIN_WIDTH * Math.max(1, fontScale));
}
