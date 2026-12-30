/**
 * Where the chat view stands after a send (#1585): the message of the person goes to the top of the view, and the
 * answer grows below it with no scroll. The math only: `send-room.ts` measures and moves the page.
 */
import { followsBottom, type ScrollPlace } from "./conversation-parts.ts";

/**
 * - `end`: the view follows the newest message.
 * - `message`: the view holds the sent message at its place.
 * - `free`: the person reads somewhere else, so nothing moves the view.
 */
export type ViewMode = "end" | "message" | "free";

/** The most of the view that the sent message takes. A taller message shows its end, so the answer starts in view. */
const messageShare = 0.4;

/** The parts of the view that decide the place of the sent message, in px from the top of the content. */
export interface MessagePlace {
  readonly top: number;
  readonly bottom: number;
  /** The space above the first message of a chat. */
  readonly padding: number;
  /** The space between two messages, so the message before the sent one ends just above the view. */
  readonly gap: number;
  /** The height of the view. */
  readonly visible: number;
}

/** The scroll of the view that shows the sent message at its top. The first message of a chat needs none. */
export function messageScroll(place: MessagePlace): number {
  const atTop = place.top <= place.padding ? 0 : place.top - place.gap;
  return Math.max(0, atTop, place.bottom - place.visible * messageShare);
}

/** True for two scrolls at the same place. A browser rounds a scroll to a pixel of the screen. */
export function samePlace(top: number, other: number): boolean {
  return Math.abs(top - other) <= 2;
}

/**
 * The mode of a view with a sent message after a scroll. A scroll that leaves the message at its place, such as one
 * back to it, holds it. Away from it, the view follows its end as any chat does.
 * `messageTop` is the scroll that shows the message at its place.
 */
export function modeAfterScroll(
  mode: ViewMode,
  previous: { readonly top: number; readonly height: number },
  place: ScrollPlace,
  messageTop: number,
): ViewMode {
  if (samePlace(place.top, messageTop)) return "message";
  return followsBottom(mode === "end", previous, place) ? "end" : "free";
}
