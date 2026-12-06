/**
 * Finds when a phone keyboard is up (#1272). A focused text field alone does not prove it: the keyboard's own button
 * and Back close the keyboard, and the focus stays in the field. So the keyboard is up only while a text field has the
 * focus and the visible part of the page is much lower than its full height. `keyboard-watch.ts` applies this to the
 * page.
 */

/** The size of the visible part of the page. */
export interface View {
  readonly width: number;
  readonly height: number;
}

/**
 * The room that a keyboard takes at least. An address bar that comes and goes takes about 60 px. The smallest phone
 * keyboard, on a turned phone, takes about 150 px.
 */
export const keyboardRoom = 120;

/**
 * The full height of the page for each width. Each width keeps its own: a phone turned with the keyboard up comes back
 * to a width it knows. With no text field focused, no keyboard is up, so the view is the full height, also a lower one,
 * such as a split screen. With a field focused, a keyboard only makes the view lower, so the tallest view counts.
 */
export function fullHeightsAfter(
  previous: ReadonlyMap<number, number>,
  view: View,
  textFieldFocused: boolean,
): Map<number, number> {
  const heights = new Map(previous);
  const known = previous.get(view.width);
  heights.set(view.width, textFieldFocused && known !== undefined ? Math.max(known, view.height) : view.height);
  return heights;
}

/** True while a phone keyboard takes the lower part of the page. */
export function keyboardIsUp(state: {
  readonly textFieldFocused: boolean;
  readonly visibleHeight: number;
  readonly fullHeight: number;
}): boolean {
  return state.textFieldFocused && state.fullHeight - state.visibleHeight >= keyboardRoom;
}
