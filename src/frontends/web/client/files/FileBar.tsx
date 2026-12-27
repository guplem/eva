/**
 * The bar above an open file on the Files page, for a text file and for an image, a sound or a
 * film: the size, the actions of the file, the button that makes the file large, and its menu.
 * The menu can also copy the file (issue 738).
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import { readAppearance } from "../ui/appearance.ts";
import { useBackLayer } from "../ui/back-layer-hook.ts";
import { useIsPhone } from "../sessions/ChatHeader.tsx";
import { copiedMs } from "../ui/CopyButton.tsx";
import { useShowError } from "../ui/show-error.ts";
import { withGroupItem } from "./file-actions.ts";
import { fileBarRoom, type FileBarRoom } from "./file-bar-room.ts";
import { sizeWords } from "../text/file-paths.ts";
import { Icon } from "../ui/icons.tsx";
import { MoreMenu, type MenuItem } from "../ui/Menu.tsx";

export function FileBar({
  size,
  views = 2,
  large,
  onLarge,
  items,
  copy = null,
  lead,
  children,
}: {
  readonly size: number;
  /** How many choices the control of `lead` holds: a Thing has three (#1570). */
  readonly views?: number;
  readonly large: boolean;
  readonly onLarge: (large: boolean) => void;
  /** The menu items of this file. The bar adds the copy item and the large item to their sections. */
  readonly items: readonly MenuItem[];
  /** Puts the file on the clipboard, or null for a file that the clipboard cannot hold. */
  readonly copy?: (() => Promise<void>) | null;
  /**
   * A control at the start of the bar, such as the choice of the formatted or the raw view. It gets true when the bar
   * is too narrow for its words, so it shows its icons alone.
   */
  readonly lead?: ((compact: boolean) => ReactNode) | undefined;
  /** The actions that show in the bar, such as Edit. */
  readonly children?: ReactNode;
}): ReactElement {
  // The large file fills the screen, so the Back button makes it small first.
  useBackLayer(large, () => onLarge(false));
  useEffect(() => {
    if (!large) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !event.defaultPrevented) onLarge(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [large, onLarge]);

  const [copied, setCopied] = useState(false);
  const showError = useShowError();
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), copiedMs);
    return () => clearTimeout(timer);
  }, [copied]);

  const bar = useRef<HTMLDivElement>(null);
  const isPhone = useIsPhone();
  /** The Appearance setting changes on the Settings page, so the file reads it once, as it opens. */
  const [oneFolder] = useState(() => readAppearance().filesView === "single");
  // A phone and the one folder view show no folder columns, so the file fills the page already.
  const canLarge = !isPhone && !oneFolder;
  const room = useBarRoom(bar, views, canLarge);
  const largeLabel = large ? "Make the file small" : "Make the file large";
  const largeIcon = large ? "shrink" : "expand";
  const largeItem: MenuItem = { label: largeLabel, icon: largeIcon, group: "View", onChoose: () => onLarge(!large) };
  const copyItem: MenuItem | null =
    copy === null
      ? null
      : {
          label: "Copy contents",
          group: "Copy",
          icon: "copy",
          onChoose: () => {
            setCopied(false);
            copy().then(
              () => setCopied(true),
              (caught: unknown) => showError(caught),
            );
          },
        };
  const withCopy = copyItem === null ? [...items] : withGroupItem(items, copyItem);
  const allItems = canLarge ? withGroupItem(withCopy, largeItem) : withCopy;
  return (
    <div className="files-file-bar" ref={bar} data-room={room}>
      {lead?.(room !== "wide")}
      <span className="files-size">{sizeWords(size)}</span>
      <div className="files-file-actions">
        {/* The menu has the same item, but a person makes the file large often, so it is one tap away. */}
        {canLarge && (
          <button
            className="icon-button"
            aria-label={largeLabel}
            data-tooltip={largeLabel}
            onClick={() => onLarge(!large)}
          >
            <Icon name={largeIcon} />
          </button>
        )}
        {copied && (
          <span role="status" className="files-size">
            <Icon name="check" /> Copied
          </span>
        )}
        {children}
        <MoreMenu items={allItems} label="File actions" />
      </div>
    </div>
  );
}

/** The room of the bar, from its width. A layout effect measures before the paint, so the bar never jumps. */
function useBarRoom(bar: RefObject<HTMLDivElement | null>, views: number, hasLarge: boolean): FileBarRoom {
  const [room, setRoom] = useState<FileBarRoom>("wide");
  useLayoutEffect(() => {
    const element = bar.current;
    if (element === null) return;
    const measure = (): void => setRoom(fileBarRoom(element.offsetWidth, views, hasLarge));
    measure();
    // A turned phone, a dragged divider or a large file gives the bar a new width.
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [bar, views, hasLarge]);
  return room;
}
