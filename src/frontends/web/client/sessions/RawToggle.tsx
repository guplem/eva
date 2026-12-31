import { useEffect, useLayoutEffect, useRef, type ReactElement } from "react";
import { scrollToKeepPlace } from "./send-room.ts";
import { skipNextMorph } from "./bubble-morph-player.ts";
import { Icon } from "../ui/icons.tsx";

/**
 * The switch of a message between its formatted text and its Markdown source in colour (#1393). Only an icon, as Read
 * aloud, so the actions of an answer keep one row. The state lives in the page only: each load shows the formatted text.
 * The text above the switch changes its height at once, with no morph, and the chat scrolls by the same amount. So the
 * switch stays under the finger. A chat that follows its newest message snaps to its bottom, which keeps it there too.
 */
export function RawToggle({
  raw,
  onToggle,
  className,
}: {
  readonly raw: boolean;
  readonly onToggle: () => void;
  readonly className?: string;
}): ReactElement {
  const button = useRef<HTMLButtonElement>(null);
  const placeBefore = useRef<{ readonly top: number; readonly scroll: number } | null>(null);
  useEffect(loadRawFaces, []);
  useLayoutEffect(() => {
    const element = button.current;
    const before = placeBefore.current;
    placeBefore.current = null;
    if (element === null || before === null) return;
    const moved = element.getBoundingClientRect().top - before.top;
    const view = element.closest<HTMLElement>(".branches");
    if (view !== null) scrollToKeepPlace(view, moved, before.scroll);
  }, [raw]);
  return (
    <button
      ref={button}
      type="button"
      className={className === undefined ? "ghost raw-toggle" : `ghost raw-toggle ${className}`}
      aria-label="Raw text"
      aria-pressed={raw}
      data-tooltip={raw ? formattedHint : rawHint}
      onClick={() => {
        const element = button.current;
        const view = element?.closest(".branches");
        placeBefore.current =
          element === null || view === null || view === undefined
            ? null
            : { top: element.getBoundingClientRect().top, scroll: view.scrollTop };
        const bubble = element?.closest(".message");
        if (bubble !== null && bubble !== undefined) skipNextMorph(bubble);
        onToggle();
      }}
    >
      <Icon name="code" />
    </button>
  );
}

/**
 * A browser reads a font face only when text first needs it. A face of the mono font that comes after the raw view
 * shows gives its text new line breaks. That is a second change of the size of the bubble, which morphs and moves the
 * switch away from the finger. So a message with a switch asks for the faces of the raw view at once. The browser
 * reads each face one time.
 */
function loadRawFaces(): void {
  for (const face of ["400", "600", "italic 500", "italic 600"]) {
    // Without a face, the raw view shows in the next font of the list.
    void document.fonts.load(`${face} 1em "IBM Plex Mono"`).catch(() => undefined);
  }
}

// The first line of a tooltip shows in bold (see `Tooltip.tsx`).
const rawHint = "Raw text\nShow the Markdown source of this message, with its marks in colour.";
const formattedHint = "Formatted text\nShow this message formatted again.";
