/**
 * Marks the page while a phone keyboard is up, with `data-keyboard="up"` on the root element (#1272). A rule that must
 * react to the keyboard, such as the one that hides the tab bar, reads this mark, never a focused field: the keyboard
 * closes with its own button or Back, and the focus stays in the field. `keyboard.ts` decides.
 */
import { fullHeightAfter, keyboardIsUp, type View } from "./keyboard.ts";

/** True for a field that takes text, so a phone may show its keyboard for it. */
export function isTextField(element: Element | null): boolean {
  return (
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement ||
    (element instanceof HTMLElement && element.isContentEditable) ||
    (element instanceof HTMLInputElement && !["button", "checkbox", "radio", "submit", "range"].includes(element.type))
  );
}

/** The visible part of the page. A pinch zoom also makes it smaller, so the scale gives back the window's own size. */
function viewOf(window: Window): View {
  const view = window.visualViewport;
  if (view === null) return { width: window.innerWidth, height: window.innerHeight };
  return { width: Math.round(view.width * view.scale), height: Math.round(view.height * view.scale) };
}

export function watchKeyboard(window: Window): void {
  const root = window.document.documentElement;
  let full: View | null = null;
  const update = (): void => {
    const view = viewOf(window);
    full = fullHeightAfter(full, view);
    const up = keyboardIsUp({
      textFieldFocused: isTextField(window.document.activeElement),
      visibleHeight: view.height,
      fullHeight: full.height,
    });
    if (up) root.dataset["keyboard"] = "up";
    else delete root.dataset["keyboard"];
  };
  update();
  window.visualViewport?.addEventListener("resize", update);
  window.addEventListener("resize", update);
  window.document.addEventListener("focusin", update);
  window.document.addEventListener("focusout", update);
}
