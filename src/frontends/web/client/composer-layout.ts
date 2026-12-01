/**
 * The adaptive message box (#943). On a short screen the box is one row: the + button, the text and Send. The + button
 * opens every setting of the row. The text grows with the screen, so the box always leaves room to read the chat.
 */

/**
 * A visible window lower than this folds the box on a computer with a mouse. A laptop at 150 % scaling shows about
 * 600 px under its bars, and keeps the row.
 */
export const shortWindow = 480;
/** A touch screen folds below a higher limit: its keyboard makes the visible window lower and takes half of it. */
export const shortTouchWindow = 640;

/** The share of the visible window that the text takes before it scrolls. */
const textShare = 0.28;
const fewestLines = 3;
const mostLines = 10;
/** The line of the usual 14 px text, for a browser that gives no line height. */
const usualLine = 21;

/**
 * True when the box shows one row. A phone always folds, also with the keyboard down: the keyboard takes a moment to
 * open, and a row that comes and goes in that moment would jump.
 */
export function foldsToOneRow(screen: {
  readonly visibleHeight: number;
  readonly touch: boolean;
  /** True on a screen whose short side is a phone's. */
  readonly phoneSized: boolean;
}): boolean {
  if (screen.touch) return screen.phoneSized || screen.visibleHeight < shortTouchWindow;
  return screen.visibleHeight < shortWindow;
}

/** The tallest height of the text before it scrolls, in whole lines: 3 to 10, by the height of the visible window. */
export function autoTextHeight(visibleHeight: number, lineHeight: number): number {
  const line = Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight : usualLine;
  const fit = Math.floor((visibleHeight * textShare) / line);
  const lines = Number.isFinite(fit) ? Math.min(mostLines, Math.max(fewestLines, fit)) : fewestLines;
  return lines * line;
}

/** The share of the visible window that the + menu takes at most. */
const plusMenuShare = 0.7;
/** The + menu shows a few items even when the chat leaves less room above the box. */
const plusMenuFewest = 120;

/**
 * The height of the + menu. The chat cuts what passes its top, so the menu stays inside `roomAbove`: the room between
 * the top of the chat and the menu's lower edge. On a low phone window the header would hide the first items (#1164).
 */
export function plusMenuHeight(space: { visibleHeight: number; roomAbove: number }): number {
  const share = Math.round(space.visibleHeight * plusMenuShare);
  if (!Number.isFinite(space.roomAbove)) return share;
  return Math.max(plusMenuFewest, Math.min(share, Math.floor(space.roomAbove)));
}
