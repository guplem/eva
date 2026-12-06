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
 * The full height of the page: the tallest view at this width. A keyboard and an address bar only make the view lower.
 * A new width is a turned phone or a resized window, which has another full height.
 */
export function fullHeightAfter(previous: View | null, view: View): View {
  if (previous?.width !== view.width || view.height > previous.height) return view;
  return previous;
}

/** True while a phone keyboard takes the lower part of the page. */
export function keyboardIsUp(state: {
  readonly textFieldFocused: boolean;
  readonly visibleHeight: number;
  readonly fullHeight: number;
}): boolean {
  return state.textFieldFocused && state.fullHeight - state.visibleHeight >= keyboardRoom;
}
