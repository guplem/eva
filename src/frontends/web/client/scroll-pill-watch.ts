/**
 * The pearl scrollbar of a phone (#1307). Chrome on Android draws a flat grey strip at the edge of a
 * box, which looks like a broken border, and a page cannot style it. So the phone hides it in
 * `styles.css`, and this file draws the pearl pill instead. The pill shows only while a box scrolls,
 * as on Android and iOS: the cut content already shows that the box scrolls. It is only a sign, so a
 * finger cannot drag it. `scroll-pill.ts` decides its place.
 */
import { pillOf, type Direction, type Rect } from "./scroll-pill.ts";

/** The complement of the desktop query of the pearl scrollbar in `styles.css`. */
export const phoneScrollbarQuery = "not all and (hover: hover) and (pointer: fine)";

/** The boxes that hide their scrollbar on the desktop too. Keep in step with the pearl scrollbar rules of `styles.css`. */
const noPill = ".main-nav-scroll, .files-favorites ul, .files-trail, .composer-replies";

/** How long the pill stays after the last scroll, before it fades. */
const shownMs = 700;

/** How long after a touch, a wheel or a key a scroll still counts as the person's own. */
const inputMs = 1000;

/** The inputs that scroll a box by the person's hand. */
const scrollInputs = ["touchstart", "touchmove", "wheel", "keydown"] as const;

function scrolledBox(document: Document, target: EventTarget | null): Element | null {
  if (target === document) return document.scrollingElement;
  return target instanceof Element ? target : null;
}

/** The visible part of a box, inside its border. The page itself fills the window. */
function boxOf(element: Element, window: Window): Rect {
  if (element === window.document.scrollingElement) {
    return { left: 0, top: 0, width: element.clientWidth, height: element.clientHeight };
  }
  const outer = element.getBoundingClientRect();
  return {
    left: outer.left + element.clientLeft,
    top: outer.top + element.clientTop,
    width: element.clientWidth,
    height: element.clientHeight,
  };
}

export function watchScrollPills(window: Window): void {
  const { document } = window;
  const phone = window.matchMedia(phoneScrollbarQuery);
  const pill = document.createElement("div");
  pill.className = "scroll-pill";
  pill.setAttribute("aria-hidden", "true");
  const last = new WeakMap<Element, { left: number; top: number }>();
  let hide: ReturnType<typeof setTimeout> | undefined;
  let inputAt = Number.NEGATIVE_INFINITY;
  let shownFor: Element | null = null;

  const show = (element: Element): void => {
    const before = last.get(element);
    const now = { left: element.scrollLeft, top: element.scrollTop };
    last.set(element, now);
    // The axis that moved. On the first scroll of a box, the pill tries the vertical axis first.
    const direction: Direction = before?.top === now.top && before.left !== now.left ? "horizontal" : "vertical";
    const content = { left: now.left, top: now.top, width: element.scrollWidth, height: element.scrollHeight };
    const box = boxOf(element, window);
    const place =
      pillOf(box, content, direction) ?? pillOf(box, content, direction === "vertical" ? "horizontal" : "vertical");
    if (place === null) return;
    if (!pill.isConnected) document.body.append(pill);
    pill.style.left = `${String(place.left)}px`;
    pill.style.top = `${String(place.top)}px`;
    pill.style.width = `${String(place.width)}px`;
    pill.style.height = `${String(place.height)}px`;
    pill.dataset["shown"] = "true";
    shownFor = element;
    clearTimeout(hide);
    hide = setTimeout(() => {
      delete pill.dataset["shown"];
      shownFor = null;
    }, shownMs);
  };

  for (const input of scrollInputs) {
    window.addEventListener(
      input,
      () => {
        inputAt = window.performance.now();
      },
      { capture: true, passive: true },
    );
  }

  // A scroll event does not bubble, but the document catches each one on its way down.
  document.addEventListener(
    "scroll",
    (event) => {
      if (!phone.matches) return;
      const element = scrolledBox(document, event.target);
      if (element === null) return;
      if (element.closest(noPill) !== null) return;
      // A scroll that the app makes, such as a chat that follows a new answer, shows no pill.
      // A fling goes on after the finger lifts, so a box that shows its pill keeps it.
      const byHand = window.performance.now() - inputAt < inputMs;
      if (!byHand && element !== shownFor) return;
      show(element);
    },
    { capture: true, passive: true },
  );
}
