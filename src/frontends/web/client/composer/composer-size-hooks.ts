/** The sizes that the message box measures on the page. */
import { useEffect, useState, type RefObject } from "react";
import { heightShare, readComposerHeight, saveComposerHeight } from "./composer-height.ts";

/** True on a screen whose short side is a phone's, so a tablet keeps the settings row. */
export function isPhoneSized(): boolean {
  return Math.min(window.screen.width, window.screen.height) < 600;
}

/** The height of the part of the page that the person sees. A phone keyboard makes it lower. */
export function useVisibleHeight(): number {
  // A pinch zoom also makes the visible part smaller, so the scale gives back the window's own height.
  const read = (): number => {
    const view = window.visualViewport;
    return view === null ? window.innerHeight : view.height * view.scale;
  };
  const [height, setHeight] = useState(read);
  useEffect(() => {
    const follow = (): void => setHeight(read());
    window.visualViewport?.addEventListener("resize", follow);
    window.addEventListener("resize", follow);
    return () => {
      window.visualViewport?.removeEventListener("resize", follow);
      window.removeEventListener("resize", follow);
    };
  }, []);
  return height;
}

/** The height of one line of the text, so the box grows in whole lines. NaN until the box is on the page. */
export function useLineHeight(box: RefObject<HTMLTextAreaElement | null>, changes: readonly unknown[]): number {
  const [line, setLine] = useState(Number.NaN);
  useEffect(() => {
    const element = box.current;
    if (element !== null) setLine(Number.parseFloat(getComputedStyle(element).lineHeight));
  }, [box, ...changes]);
  return line;
}

/** A box at least this tall shows the handle, even when its text does not scroll. */
const tallText = 96;

/**
 * The tallest height of the text, as a share of the window, and whether the handle shows (issue 660). A box with a
 * line or two has nothing to resize, so the handle shows only when the text scrolls or the box is tall.
 */
export function useComposerHeight(
  box: RefObject<HTMLTextAreaElement | null>,
  text: string,
): {
  readonly share: number | null;
  readonly tall: boolean;
  /** True when the text does not fit and scrolls, so the box offers the large editor. */
  readonly overflows: boolean;
  readonly onHeight: (height: number | null) => void;
  readonly sizeFrom: (grow: boolean) => number;
} {
  const [share, setShare] = useState(readComposerHeight);
  const [tall, setTall] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    const measure = (): void => {
      const scrolls = element.scrollHeight > element.clientHeight + 1;
      setOverflows(scrolls);
      setTall(scrolls || element.clientHeight >= tallText);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [box, text, share]);
  const onHeight = (height: number | null): void => {
    const next = height === null ? null : heightShare(height, window.innerHeight);
    saveComposerHeight(next);
    // A drag writes pixels on the box. An unchanged share renders nothing, so the box would keep them and stop following
    // the window.
    if (next !== null) box.current?.style.setProperty("--composer-height", `${String(next * 100)}dvh`);
    setShare(next);
  };
  /** A box that is shorter than its limit grows from the limit, so a drag up never lowers the limit. */
  const sizeFrom = (grow: boolean): number => {
    const element = box.current;
    if (element === null) return 0;
    const shown = element.getBoundingClientRect().height;
    return grow ? Math.max(shown, Number.parseFloat(getComputedStyle(element).maxHeight) || shown) : shown;
  };
  return { share, tall, overflows, onHeight, sizeFrom };
}
