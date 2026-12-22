/**
 * The place of the pearl scrollbar pill that a phone draws itself (#1307). The sizes match the pearl
 * scrollbar of the desktop in `styles/ui-scrollbars.css`: a 6 px pill, 4 px from the edge, and a track that keeps
 * 16 px clear of each end of the box, so the pill never touches a round corner.
 */

/** The complement of the desktop query of the pearl scrollbar in `styles/ui-scrollbars.css`. */
export const phoneScrollbarQuery = "not all and (hover: hover) and (pointer: fine)";

/** The boxes that hide their scrollbar on the desktop too. A test keeps it in step with the Firefox rules of `styles/ui-scrollbars.css`. */
export const noPill = ".main-nav-scroll, .files-favorites ul, .files-trail, .composer-replies";

const thickness = 6;
const edgeGap = 4;
const endGap = 16;
const shortest = 32;

/** One axis of a box: where it starts on the screen, how long it is, how far it scrolled and how long its content is. */
export interface Axis {
  readonly start: number;
  readonly length: number;
  readonly offset: number;
  readonly total: number;
}

export interface Span {
  readonly start: number;
  readonly length: number;
}

/** The pill on one axis, or null when the box shows all its content on that axis. */
export function pillAlong(axis: Axis): Span | null {
  // A rounded size can leave one hidden pixel that nobody can scroll to.
  if (axis.total <= axis.length + 1) return null;
  const track = axis.length - 2 * endGap;
  const length = Math.min(track, Math.max(shortest, (track * axis.length) / axis.total));
  const reach = axis.total - axis.length;
  // A bounce at an end scrolls past it for a moment. The pill stays at the end of its track.
  const share = Math.min(1, Math.max(0, axis.offset / reach));
  return { start: axis.start + endGap + share * (track - length), length };
}

export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export type Direction = "vertical" | "horizontal";

/**
 * The pill of a box on the screen. `box` is the visible part of the box, inside its border.
 * `content` holds how far the box scrolled (`left`, `top`) and the size of its content.
 */
export function pillOf(box: Rect, content: Rect, direction: Direction): Rect | null {
  if (direction === "vertical") {
    const span = pillAlong({ start: box.top, length: box.height, offset: content.top, total: content.height });
    if (span === null) return null;
    return { left: box.left + box.width - edgeGap - thickness, top: span.start, width: thickness, height: span.length };
  }
  const span = pillAlong({ start: box.left, length: box.width, offset: content.left, total: content.width });
  if (span === null) return null;
  return { left: span.start, top: box.top + box.height - edgeGap - thickness, width: span.length, height: thickness };
}
