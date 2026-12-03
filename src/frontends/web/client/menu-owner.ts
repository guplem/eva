/**
 * Finds the element whose context menu a press opens. An element marks its menu with `data-context-menu`.
 * The value "true" gives the menu to every part of the element. A CSS selector, such as "a.vault-link",
 * gives it only to the parts that match. A press on any other part goes to a menu further out.
 */
export function menuOwnerOf(target: Element): Element | null {
  for (
    let owner = target.closest("[data-context-menu]");
    owner !== null;
    owner = owner.parentElement?.closest("[data-context-menu]") ?? null
  ) {
    const only = owner.getAttribute("data-context-menu") ?? "true";
    if (only === "true") return owner;
    const part = target.closest(only);
    if (part !== null && owner.contains(part)) return owner;
  }
  return null;
}
