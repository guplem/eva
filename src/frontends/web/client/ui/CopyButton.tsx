/** One Copy button for a chat answer and for a code block, and the copy of a menu item. */
import { useEffect, useState, type ReactElement } from "react";
import { useShowError } from "../alerts/error-toast.tsx";
import { Icon } from "./icons.tsx";
import { Toast } from "./Toast.tsx";

/** How long a Copy button says "Copied". */
export const copiedMs = 2_000;

/**
 * `name` tells a screen reader what the button copies; "Copied" names itself. A button with
 * `iconOnly`, such as one over a code block, shows its name as a tooltip, so it takes little room.
 */
export function CopyButton({
  text,
  name,
  iconOnly = false,
}: {
  /** A function reads the text at the tap, when the page may show more of it than at render. */
  readonly text: string | (() => string);
  readonly name?: string;
  readonly iconOnly?: boolean;
}): ReactElement {
  const [copied, setCopied] = useState(false);
  const showError = useShowError();
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), copiedMs);
    return () => clearTimeout(timer);
  }, [copied]);
  const label = copied ? "Copied" : "Copy";
  const naming = iconOnly
    ? { "aria-label": copied ? label : (name ?? label), "data-tooltip": copied ? label : (name ?? label) }
    : name === undefined || copied
      ? {}
      : { "aria-label": name };
  return (
    <button
      className="ghost"
      {...naming}
      onClick={() => {
        copyText(typeof text === "string" ? text : text())
          .then(() => setCopied(true))
          .catch((caught: unknown) => showError(caught));
      }}
    >
      <Icon name={copied ? "check" : "copy"} />
      {!iconOnly && label}
    </button>
  );
}

/** The Clipboard API needs a secure page. A page over plain HTTP uses a hidden text box instead. */
export async function copyText(text: string): Promise<void> {
  if (window.isSecureContext && "clipboard" in navigator) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  // A fixed box at the top does not scroll the page. iOS zooms into a box with text under 16 px.
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "0";
  area.style.fontSize = "16px";
  area.style.opacity = "0";
  // The text box takes the focus, so give it back to the button: a keyboard user keeps their place.
  const focused = document.activeElement;
  document.body.append(area);
  area.select();
  // iOS Safari often ignores select() on a read-only box.
  area.setSelectionRange(0, text.length);
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- the only way to copy on a page that is not secure.
  const copied = document.execCommand("copy");
  area.remove();
  // iOS does not focus a tapped button, so the focus can be the message box: focusing it again opens the keyboard.
  if (focused instanceof HTMLButtonElement) focused.focus({ preventScroll: true });
  if (!copied) throw new Error("This browser cannot copy here. Select the text and copy it.");
}

/**
 * Copy from a menu: it copies the text, then says `message`. Draw `toast` next to the menu.
 * `after` runs once the copy worked, such as to close the dialog of the button.
 */
export function useCopyToast(message = "Copied."): {
  readonly copy: (text: string, after?: () => void) => void;
  readonly toast: ReactElement | null;
  readonly hide: () => void;
} {
  const showError = useShowError();
  // A count, so a second copy starts the toast again.
  const [copies, setCopies] = useState(0);
  const copy = (text: string, after?: () => void): void => {
    copyText(text)
      .then(() => {
        after?.();
        setCopies((count) => count + 1);
      })
      .catch((caught: unknown) => showError(caught));
  };
  const hide = (): void => setCopies(0);
  const toast = copies > 0 ? <Toast key={copies} message={message} onClose={hide} /> : null;
  return { copy, toast, hide };
}
