/**
 * How much room the bar of an open file has (#1393). The bar takes the width of the pane of the file, whatever it
 * holds, so its width decides what it shows. A column of the Files page and a phone are too narrow for the words
 * of the Formatted / Raw control, and a narrow phone is also too narrow for the size of the file. With the three
 * modes of a Thing, the narrowest phone has no room for the word of Edit either (#1570).
 */
export type FileBarRoom = "wide" | "narrow" | "tight" | "least";

// The widths are for a control with two choices.
/** From this width, the bar holds the control with its words, the size and the actions of the file in one row. */
const wideWidth = 500;
/** From this width, the bar holds the icons of the control, the size and the actions in one row. */
const narrowWidth = 340;
/** The room of one more choice, such as the form of a Thing (#1570): with its word, and as an icon alone. */
const wordChoice = 80;
const iconChoice = 44;
/** Below this width, a bar with more than two choices shows its actions as icons too. */
const leastWidth = 336;

export function fileBarRoom(width: number, views = 2): FileBarRoom {
  const more = views - 2;
  // A bar with no width is not laid out yet. It shows everything until it gets its width.
  if (width === 0 || width >= wideWidth + more * wordChoice) return "wide";
  if (width >= narrowWidth + more * iconChoice) return "narrow";
  return more > 0 && width < leastWidth ? "least" : "tight";
}
