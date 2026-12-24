/**
 * The one menu of the page. `MenuList` draws the items of every menu, such as "More actions".
 * `useContextMenu` opens the same list at the pointer on a right click, or on a long press on a
 * phone. Only an element with Eva actions blocks the browser's own menu, so text keeps copy and paste.
 */
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./icons.tsx";
import { placeMenu, roomBelow, type MenuPlace, type Point } from "./menu-place.ts";
import { clickAfterLiftMs, longPressMs, longPressSlop } from "./long-press.ts";
import { useBackLayer } from "./back-layer-hook.ts";
import { menuOwnerOf } from "./menu-owner.ts";
import { useExitFadeRef } from "./exit-fade.ts";

export interface MenuItem {
  readonly label: string;
  readonly icon?: IconName;
  readonly danger?: boolean;
  /** A heading above the item. Each run of items with one group gets one heading. */
  readonly group?: string;
  /** The icon of the heading. The first item of each group gives it. */
  readonly groupIcon?: IconName;
  /** A turned-off item stays in the list, so the person sees that it exists. */
  readonly disabled?: boolean;
  /** A short word at the end of the row, such as why the item is turned off. */
  readonly hint?: string;
  readonly onChoose: () => void;
  /** A submenu. A press shows these items in place of the menu, with a way back, and `onChoose` does not run. */
  readonly items?: readonly MenuItem[];
}

interface MenuListProps {
  readonly items: readonly MenuItem[];
  /** The name that a screen reader reads for the menu, such as "Chat actions". */
  readonly label: string;
  readonly className: string;
  readonly style?: CSSProperties;
  readonly listRef?: RefObject<HTMLDivElement | null>;
  /** `refocus` is true when the focus must go back to the element that opened the menu. */
  readonly onClose: (refocus: boolean) => void;
  /** False leaves the focus where it is, such as in the message box, so a phone keyboard stays as it is. */
  readonly takesFocus?: boolean;
  /** Runs when a submenu takes the place of the items, or gives it back: the menu has another size then. */
  readonly onSwitch?: () => void;
}

/** The items, with the keys of a menu: the arrows, Home, End, Escape and Tab. */
export function MenuList({
  items,
  label,
  className,
  style,
  listRef,
  onClose,
  takesFocus = true,
  onSwitch,
}: MenuListProps): ReactElement {
  const own = useRef<HTMLDivElement>(null);
  const menu = listRef ?? own;
  // A long press opens a menu on a phone, so the Back button closes it, as in the phone's own apps.
  useBackLayer(true, () => onClose(false));
  const menuRef = useExitFadeRef(menu);

  useEffect(() => {
    // No scroll: a fixed menu takes the focus before it is at its place.
    if (takesFocus) menu.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [menu, takesFocus]);

  // By its label, because each render of the page makes new items.
  const [submenu, setSubmenu] = useState<string | null>(null);
  const opened = items.find((item) => item.label === submenu && item.items !== undefined);
  // A submenu at the side does not fit on a phone, so it takes the place of the menu on each device.
  const shown = opened?.items === undefined ? items : [backItem, ...opened.items];
  /** The label of the item that gets the focus after a switch. The item that had it is gone. */
  const focusNext = useRef<string | null>(null);
  const show = (next: MenuItem | null): void => {
    focusNext.current = next === null ? submenu : (next.items?.[0]?.label ?? null);
    setSubmenu(next?.label ?? null);
    onSwitch?.();
  };
  useEffect(() => {
    const label = focusNext.current;
    focusNext.current = null;
    if (label === null) return;
    const index = shown.findIndex((item) => item.label === label);
    menu.current?.querySelectorAll("button")[index]?.focus({ preventScroll: true });
    // Only a switch moves the focus, not a render with new items.
  }, [submenu]);

  /** Moves the focus by `step` items, or to the first or the last item. */
  const moveFocus = (step: number | "first" | "last"): void => {
    const buttons = [...(menu.current?.querySelectorAll("button") ?? [])];
    const current = buttons.findIndex((button) => button === document.activeElement);
    const next =
      step === "first" ? 0 : step === "last" ? buttons.length - 1 : (current + step + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };

  const onKeyDown = (event: ReactKeyboardEvent): void => {
    // Tab leaves the menu, so the menu closes. The focus goes back to the opener first,
    // so Tab moves on from there, not from the top of the page.
    if (event.key === "Tab") {
      onClose(true);
      return;
    }
    if (event.key === "Escape") onClose(true);
    else if (event.key === "ArrowDown") moveFocus(1);
    else if (event.key === "ArrowUp") moveFocus(-1);
    else if (event.key === "Home") moveFocus("first");
    else if (event.key === "End") moveFocus("last");
    else if (event.key === "ArrowLeft" && opened !== undefined) show(null);
    else if (event.key === "ArrowRight" && isSubmenuButton(document.activeElement)) document.activeElement.click();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      className={`menu ${className}${opened === undefined ? "" : " submenu"}`}
      role="menu"
      aria-label={label}
      ref={menuRef}
      style={style}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        // A tap on an item keeps the focus where it is, so a phone keyboard stays as it is.
        if (!takesFocus) event.preventDefault();
      }}
    >
      <MenuItems
        items={shown}
        itemRole="menuitem"
        onChosen={() => onClose(false)}
        onSubmenu={(item) => show(item === backItem ? null : item)}
      />
    </div>
  );
}

/** The first row of a submenu. */
const backItem: MenuItem = { label: "Back", icon: "back", items: [], onChoose: () => undefined };

function isSubmenuButton(element: Element | null): element is HTMLButtonElement {
  return element instanceof HTMLButtonElement && element.getAttribute("aria-haspopup") === "menu";
}

/**
 * The items of a menu, with a heading for each group. A menu inside a dialog, such as the + menu of the message box,
 * shows them as plain buttons and keeps the focus where it is.
 */
export function MenuItems({
  items,
  itemRole,
  divided = false,
  onChosen,
  onSubmenu,
}: {
  readonly items: readonly MenuItem[];
  /** "menuitem" inside a menu. A list of buttons inside a dialog gives none. */
  readonly itemRole?: "menuitem";
  /** True draws a line between each run of items, as the + menu of the message box does (#1164). */
  readonly divided?: boolean;
  /** Runs before the chosen item, so the list closes first. */
  readonly onChosen: () => void;
  /** Runs for an item that has a submenu, and the list stays open. */
  readonly onSubmenu?: (item: MenuItem) => void;
}): ReactElement {
  const groupId = useId();
  const button = (item: MenuItem): ReactElement => (
    <button
      key={item.label}
      role={itemRole}
      className={item.danger === true ? "danger" : undefined}
      // Not `disabled`: a turned-off item keeps the focus, so the arrow keys and a screen reader still reach it.
      aria-disabled={item.disabled === true ? true : undefined}
      aria-haspopup={item.items !== undefined && item !== backItem ? "menu" : undefined}
      onClick={() => {
        if (item.disabled === true) return;
        if (item.items !== undefined) {
          onSubmenu?.(item);
          return;
        }
        onChosen();
        item.onChoose();
      }}
    >
      {item.icon !== undefined && <Icon name={item.icon} />} {item.label}
      {item.hint !== undefined && <span className="menu-hint">{item.hint}</span>}
      {item.items !== undefined && item !== backItem && (
        <span className="menu-hint">
          <Icon name="back" className="flip" />
        </span>
      )}
    </button>
  );
  return (
    <>
      {menuGroups(items).map((group, index) => (
        <Fragment key={String(index)}>
          {divided && index > 0 && <hr className="menu-divider" />}
          {group.name === undefined ? (
            group.items.map(button)
          ) : (
            <div role="group" aria-labelledby={`${groupId}-${String(index)}`}>
              <span className="menu-group" id={`${groupId}-${String(index)}`}>
                {group.items[0]?.groupIcon !== undefined && <Icon name={group.items[0].groupIcon} />}
                {group.name}
              </span>
              {group.items.map(button)}
            </div>
          )}
        </Fragment>
      ))}
    </>
  );
}

/** Each run of items with one group, in order. Items with no group form runs too. */
function menuGroups(items: readonly MenuItem[]): { name: string | undefined; items: MenuItem[] }[] {
  const groups: { name: string | undefined; items: MenuItem[] }[] = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last !== undefined && last.name === item.group) last.items.push(item);
    else groups.push({ name: item.group, items: [item] });
  }
  return groups;
}

/** The less common actions of a part of the page. Escape or a tap outside closes it; the arrow keys move between the items. */
export function MoreMenu({
  items,
  label,
  toggle,
}: {
  readonly items: readonly MenuItem[];
  /** The name that a screen reader reads for the open menu, such as "Chat actions". */
  readonly label: string;
  /** Pass a ref when the caller must move the focus back to the button, for example after a dialog closes. */
  readonly toggle?: RefObject<HTMLButtonElement | null>;
}): ReactElement {
  return (
    <MenuButton
      items={items}
      label={label}
      className="icon-button"
      name="More actions"
      {...(toggle === undefined ? {} : { toggle })}
    >
      <Icon name="more" />
    </MenuButton>
  );
}

/** A button that opens a menu below it, such as "More actions", or the two kinds of a new project chat. */
export function MenuButton({
  items,
  label,
  toggle,
  className,
  name,
  disabled = false,
  turnedOff = false,
  busy = false,
  fromStart = false,
  above = false,
  keepFocus = false,
  children,
}: {
  readonly items: readonly MenuItem[];
  /** The name that a screen reader reads for the open menu, such as "Chat actions". */
  readonly label: string;
  /** Pass a ref when the caller must move the focus back to the button, for example after a dialog closes. */
  readonly toggle?: RefObject<HTMLButtonElement | null>;
  readonly className: string;
  /** The name and the tooltip of a button that shows only an icon. A button with words needs none. */
  readonly name?: string;
  readonly disabled?: boolean;
  /**
   * Turned off with `aria-disabled`, such as while the message box waits for a model. Unlike `disabled`, the
   * button keeps the focus that a chosen item gives back to it.
   */
  readonly turnedOff?: boolean;
  readonly busy?: boolean;
  /** Opens the menu from the left edge of the button, for a button near the left of the screen. */
  readonly fromStart?: boolean;
  /** Opens the menu above the button, for a button at the bottom of the page, such as in the message box. */
  readonly above?: boolean;
  /**
   * A press with the pointer leaves the focus in the message box, so a phone keyboard stays as it is. A key press
   * still moves the focus into the menu, so the arrow keys work.
   */
  readonly keepFocus?: boolean;
  readonly children: ReactNode;
}): ReactElement {
  const [open, setOpen] = useState(false);
  /** False while a menu that keeps the focus is open from a pointer press. */
  const [takesFocus, setTakesFocus] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const own = useRef<HTMLButtonElement>(null);
  const button = toggle ?? own;
  const list = useRef<HTMLDivElement>(null);
  /** A long menu, such as the menu of a vault file, stops at the edge that the person sees, and scrolls. */
  const [maxHeight, setMaxHeight] = useState<number | null>(null);
  /** Counts the switches to a submenu and back: each one gives the menu another height. */
  const [switches, setSwitches] = useState(0);
  useLayoutEffect(() => {
    const element = list.current;
    if (!open || above || element === null) {
      setMaxHeight(null);
      return;
    }
    // The height of the content, without the grow of the open animation and without a limit of the last items.
    setMaxHeight(roomBelow(element.getBoundingClientRect().top, element.scrollHeight, clipBottomOf(element)));
  }, [open, above, switches]);
  const close = (refocus: boolean): void => {
    setOpen(false);
    // A menu that never took the focus leaves it where it is.
    if (refocus && takesFocus) button.current?.focus();
  };
  // A press outside keeps the focus where it went. A chosen item unmounts with the focus, so the
  // button takes it back, unless the item moved it, as a dialog does.
  const closeList = (refocus: boolean): void => {
    close(refocus);
    if (refocus) return;
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) button.current?.focus();
    });
  };
  useDismissOutside(open, root, close);

  return (
    <div className="more-picker" ref={root}>
      <button
        ref={button}
        className={className}
        aria-label={name}
        data-tooltip={name}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        aria-disabled={turnedOff ? true : undefined}
        aria-busy={busy}
        onPointerDown={(event) => {
          if (keepFocus) event.preventDefault();
        }}
        onClick={(event) => {
          if (turnedOff) return;
          // A click from a key has no count of presses.
          setTakesFocus(!keepFocus || event.detail === 0);
          setOpen((isOpen) => !isOpen);
        }}
      >
        {children}
      </button>
      {open && (
        <MenuList
          items={items}
          label={label}
          className={["more-menu", ...(fromStart ? ["from-start"] : []), ...(above ? ["above"] : [])].join(" ")}
          listRef={list}
          takesFocus={takesFocus}
          {...(maxHeight === null ? {} : { style: { maxHeight, overflowY: "auto", overscrollBehavior: "contain" } })}
          onClose={closeList}
          onSwitch={() => setSwitches((count) => count + 1)}
        />
      )}
    </div>
  );
}

/** Calls `onDismiss` on a press outside `root` or on Escape, for as long as `open` is true. */
export function useDismissOutside(
  open: boolean,
  root: RefObject<HTMLElement | null>,
  /** `refocus` is true for Escape: the focus goes back to the element that opened the menu. */
  onDismiss: (refocus: boolean) => void,
): void {
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: PointerEvent): void => {
      if (!(event.target instanceof Node) || root.current?.contains(event.target) !== true) dismiss.current(false);
    };
    // The list reads Escape too. This one works when a press on the list's edge took the focus away.
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      // The page's own Escape, such as the large file view, ignores a key that closed a menu.
      event.preventDefault();
      dismiss.current(true);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, root]);
}

/** The props that an element with a context menu takes. */
export interface ContextMenuProps {
  /** `true`, or the selector of the parts that open the menu. `menu-owner.ts` reads it. */
  readonly "data-context-menu": true | string;
  readonly onContextMenu: (event: ReactMouseEvent<HTMLElement>) => void;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerUp: () => void;
  readonly onPointerCancel: () => void;
  readonly onClickCapture: (event: ReactMouseEvent<HTMLElement>) => void;
}

/** A menu whose items depend on the part that opened it, such as one link of an answer. */
type ForOpener<T> = T | ((opener: HTMLElement) => T);

/**
 * Gives an element a context menu. Spread `props` on the element, and draw `menu` next to it.
 * A right click, the menu key, Shift+F10 and a long press open it.
 * `only` limits the menu to the parts that match a selector, such as the vault links of an answer
 * that is HTML text. The part becomes the opener, and the rest of the element keeps the browser's menu.
 */
export function useContextMenu(
  items: ForOpener<readonly MenuItem[]>,
  label: ForOpener<string>,
  { only }: { readonly only?: string } = {},
): { readonly props: ContextMenuProps; readonly menu: ReactElement | null } {
  const [opened, setOpened] = useState<{ readonly at: Point; readonly opener: HTMLElement } | null>(null);
  const press = useRef<{ readonly at: Point; readonly timer: ReturnType<typeof setTimeout> } | null>(null);
  const longPressed = useRef(false);
  // The touch that opened the menu ends in a click, and that click must not open the item. Only a
  // click right after the finger lifts counts, so a later click from a keyboard or a screen reader works.
  const dropClickUntil = useRef(0);

  const stopPress = (): void => {
    if (press.current !== null) clearTimeout(press.current.timer);
    press.current = null;
  };
  useEffect(() => stopPress, []);

  const open = (at: Point, opener: HTMLElement): void => {
    stopPress();
    // The timer of a long press keeps the element of the press, which a new render can replace.
    if (!opener.isConnected) return;
    setOpened({ at, opener });
  };

  /** The element that opens the menu: the element itself, or its part that matches `only`. */
  const openerOf = (event: ReactMouseEvent<HTMLElement>): HTMLElement | null => {
    if (only === undefined) return event.currentTarget;
    const part = event.target instanceof Element ? event.target.closest(only) : null;
    return part instanceof HTMLElement && event.currentTarget.contains(part) ? part : null;
  };

  const props: ContextMenuProps = {
    "data-context-menu": only ?? true,
    onContextMenu: (event) => {
      // A row inside a folder column has its own menu, so the column leaves the press to it.
      if (innerOwnsMenu(event)) return;
      const opener = openerOf(event);
      if (opener === null || keepsBrowserMenu(event, opener)) {
        // The browser shows its own menu, so the timer of a long press must not open Eva's over it.
        stopPress();
        return;
      }
      event.preventDefault();
      // A long press on Android sends this event before the timer ends, and the lift still ends in a click.
      if (press.current !== null) longPressed.current = true;
      // The menu key and Shift+F10 give no pointer place, so the menu opens under the element.
      if (event.clientX === 0 && event.clientY === 0) {
        const box = opener.getBoundingClientRect();
        open({ x: box.left, y: box.bottom }, opener);
      } else {
        open({ x: event.clientX, y: event.clientY }, opener);
      }
    },
    onPointerDown: (event) => {
      longPressed.current = false;
      if (innerOwnsMenu(event)) return;
      // Android sends a contextmenu event on a long press. Safari on an iPhone sends none, so a timer opens it.
      if (event.pointerType !== "touch" || inInnerDialog(event)) return;
      stopPress();
      const opener = openerOf(event);
      if (opener === null) return;
      const at = { x: event.clientX, y: event.clientY };
      press.current = {
        at,
        timer: setTimeout(() => {
          longPressed.current = true;
          open(at, opener);
        }, longPressMs),
      };
    },
    onPointerMove: (event) => {
      const start = press.current?.at;
      if (start === undefined) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > longPressSlop) stopPress();
    },
    onPointerUp: () => {
      stopPress();
      if (longPressed.current) dropClickUntil.current = performance.now() + clickAfterLiftMs;
      longPressed.current = false;
    },
    onPointerCancel: () => {
      stopPress();
      longPressed.current = false;
    },
    onClickCapture: (event) => {
      if (performance.now() >= dropClickUntil.current) return;
      dropClickUntil.current = 0;
      event.preventDefault();
      event.stopPropagation();
    },
  };

  const menu =
    opened === null ? null : (
      <ContextMenu
        items={typeof items === "function" ? items(opened.opener) : items}
        label={typeof label === "function" ? label(opened.opener) : label}
        at={opened.at}
        opener={opened.opener}
        onClose={(refocus) => {
          setOpened(null);
          if (refocus && opened.opener.isConnected) opened.opener.focus();
        }}
      />
    );
  return { props, menu };
}

/** True when the press is on an element inside this one that has a menu of its own, or outside it. */
function innerOwnsMenu(event: ReactMouseEvent<HTMLElement> | ReactPointerEvent<HTMLElement>): boolean {
  // React sends the events of a portal, such as an open menu, through the element that draws it.
  if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return true;
  const owner = event.target instanceof Element ? menuOwnerOf(event.target) : null;
  return owner !== null && owner !== event.currentTarget;
}

/**
 * A dialog drawn inside the element, such as the dialog of a step of an answer, has its own text. A
 * press in it is not a press on the element.
 */
function inInnerDialog(event: ReactMouseEvent<HTMLElement> | ReactPointerEvent<HTMLElement>): boolean {
  const dialog = event.target instanceof Element ? event.target.closest('[role="dialog"]') : null;
  return dialog !== null && event.currentTarget.contains(dialog);
}

/**
 * A link or a selected text inside the element keeps the browser's menu, so the person can open the
 * link or copy a part of its text.
 */
function keepsBrowserMenu(event: ReactMouseEvent<HTMLElement>, opener: HTMLElement): boolean {
  if (inInnerDialog(event)) return true;
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (link !== null && link !== opener && opener.contains(link)) return true;
  const selection = window.getSelection();
  if (selection === null || selection.isCollapsed) return false;
  return opener.contains(selection.anchorNode) || opener.contains(selection.focusNode);
}

/** The list at a point of the screen. It closes on a press outside it, Escape, a scroll or a resize. */
function ContextMenu({
  items,
  label,
  at,
  opener,
  onClose,
}: {
  readonly items: readonly MenuItem[];
  readonly label: string;
  readonly at: Point;
  readonly opener: HTMLElement;
  readonly onClose: (refocus: boolean) => void;
}): ReactElement {
  const list = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<MenuPlace | null>(null);
  /** Counts the switches to a submenu and back: each one gives the menu another size, so it finds its place again. */
  const [switches, setSwitches] = useState(0);
  const close = useRef(onClose);
  close.current = onClose;
  useDismissOutside(true, list, onClose);

  useEffect(() => {
    // The menu has a fixed place, so it would stay behind when its element moves. A scroll of
    // another part, such as a chat that streams an answer, leaves the element in place.
    const onScroll = (event: Event): void => {
      if (event.target === document || (event.target instanceof Node && event.target.contains(opener))) {
        close.current(false);
      }
    };
    const onResize = (): void => close.current(false);
    // Any menu closes when its element leaves the page, such as a vault link of an answer that lost
    // its link, or a row that a refresh removed. The menu would float at an old place and act on an old element.
    const gone = new MutationObserver(() => {
      if (!opener.isConnected) close.current(false);
    });
    gone.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      gone.disconnect();
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [opener]);

  // Measure before the paint, so the menu never shows at a wrong place.
  useLayoutEffect(() => {
    if (list.current === null) return;
    // The size without the grow of the open animation, which scales the box for a moment.
    const size = { width: list.current.offsetWidth, height: list.current.offsetHeight };
    const viewport = { width: document.documentElement.clientWidth, height: window.innerHeight };
    setPlace(placeMenu(at, size, viewport));
  }, [at, switches]);

  return createPortal(
    <MenuList
      items={items}
      label={label}
      className="context-menu"
      listRef={list}
      // Not "visibility: hidden": the list takes the focus before the measure, and a hidden button cannot.
      // The measure is at the left edge: near the right edge, the screen would squeeze a menu with a long heading.
      style={place === null ? { opacity: 0, left: 0, top: 0 } : { left: place.left, top: place.top }}
      onSwitch={() => {
        setPlace(null);
        setSwitches((count) => count + 1);
      }}
      onClose={(refocus) => {
        onClose(refocus);
        // An item that opens a page moves no focus itself, so the focus goes back to the element that opened the menu.
        if (!refocus) {
          requestAnimationFrame(() => {
            if (document.activeElement === document.body && opener.isConnected) opener.focus();
          });
        }
      }}
    />,
    document.body,
  );
}

/** The lowest edge of the element that the person sees: the screen, or a box around it that clips it. */
function clipBottomOf(element: HTMLElement): number {
  let bottom = window.innerHeight;
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflowY !== "visible")
      bottom = Math.min(bottom, parent.getBoundingClientRect().bottom);
  }
  return bottom;
}
