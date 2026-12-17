/**
 * How much room the bar of an open file has (#1393). The bar takes the width of the pane of the file, whatever it
 * holds, so its width decides what it shows. A column of the Files page and a phone are too narrow for the words
 * of the Formatted / Raw control, and a narrow phone is also too narrow for the size of the file.
 */
export type FileBarRoom = "wide" | "narrow" | "tight";

/** From this width, the bar holds the control with its words, the size and the actions of the file in one row. */
const wideWidth = 500;
/** From this width, the bar holds the icons of the control, the size and the actions in one row. */
const narrowWidth = 340;

export function fileBarRoom(width: number): FileBarRoom {
  // A bar with no width is not laid out yet. It shows everything until it gets its width.
  if (width === 0 || width >= wideWidth) return "wide";
  return width >= narrowWidth ? "narrow" : "tight";
}
