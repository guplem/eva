/**
 * The shared dialog: a modal box with a close button. A computer always shows a box, and a phone
 * shows the form that `phoneDialogForm` picks. Escape and the Back button close only the top dialog.
 */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { useBackLayer } from "./back-layer-hook.ts";
import { keepTabInside, returnFocus } from "./dialog-focus.ts";
import { exitFade, openDialogSelector } from "./exit-fade.ts";

/**
 * The form of every dialog on a phone: a bottom sheet that slides up from the bottom, or the
 * same centred box as on a computer. Change this one value to change all of them.
 */
export const phoneDialogForm: "sheet" | "box" = "sheet";

/** The classes of the scrim of every dialog, also of each dialog that builds its own box. */
export function dialogBackdropClass(extra?: string): string {
  return ["dialog-backdrop", phoneDialogForm === "sheet" ? "phone-sheet" : "", extra ?? ""]
    .filter((name) => name !== "")
    .join(" ");
}

export function Dialog({
  label,
  onClose,
  scrimCloses = false,
  closeLabel = "Close",
  closeDisabled = false,
  back = true,
  wide = false,
  children,
}: {
  readonly label: string;
  readonly onClose: () => void;
  /** Such as "Cancel", when the dialog asks the person to confirm something. */
  readonly closeLabel?: string;
  /** True while the dialog waits for work that it cannot stop, so the close button is off. */
  readonly closeDisabled?: boolean;
  /** True for a dialog that only shows information, so a tap beside it loses nothing. */
  readonly scrimCloses?: boolean;
  /** False for a dialog that the Back button itself opens, such as the unsaved changes question. */
  readonly back?: boolean;
  /** True for a dialog that shows a file or long output to read, so a computer gives it more width. */
  readonly wide?: boolean;
  readonly children: ReactNode;
}): ReactElement {
  // Read at the first render, before a field of the dialog takes the focus.
  const [opener] = useState(() => document.activeElement);
  const close = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // Refs, so a change of `closeDisabled` or a new `onClose` does not reopen the Escape listener or its focus. A parent
  // that renders again at each live event gives a new `onClose`, and the focus must not leave a field in the dialog.
  const disabled = useRef(closeDisabled);
  disabled.current = closeDisabled;
  const closing = useRef(onClose);
  closing.current = onClose;
  useBackLayer(back, () => {
    if (!closeDisabled) onClose();
  });
  useEffect(() => {
    close.current?.focus();
    // An Escape that opened this dialog, such as in a rename field, must not close it at once.
    const openedAt = performance.now();
    const onKey = (event: KeyboardEvent): void => {
      if ((event.key !== "Escape" && event.key !== "Tab") || event.timeStamp < openedAt) return;
      // One Escape closes only the top dialog, such as the unsaved changes question over a form.
      const dialogs = document.querySelectorAll(openDialogSelector);
      if (box.current === null || dialogs[dialogs.length - 1] !== box.current) return;
      if (event.key === "Tab") {
        keepTabInside(event, box.current);
        return;
      }
      // The sheet forms, such as Push, listen on the window, after the document: they must not close too.
      event.stopPropagation();
      if (!disabled.current) closing.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      returnFocus(opener);
    };
  }, [opener]);
  return (
    <div
      ref={exitFade}
      className={dialogBackdropClass()}
      // A tap on the scrim closes the dialog; a tap inside it does not.
      onClick={scrimCloses ? (event) => event.target === event.currentTarget && onClose() : undefined}
    >
      <div
        ref={box}
        className={wide ? "dialog wide" : "dialog"}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        // A drag closes a sheet through Back, which would reach the layer below a dialog with no layer.
        data-sheet-drag={back ? undefined : "off"}
      >
        {children}
        <div className="message-actions">
          <button ref={close} onClick={onClose} disabled={closeDisabled}>
            {closeLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
