/**
 * The mode in which Files opens a Thing (#1570). It opens to read. A Thing that the person just added opens in its
 * form, and a new name in the form keeps the form open: Files draws the file again at the new path.
 */

/** The page to read, the form of a Thing, or the text of the file. Only a Thing has a form. */
export type FileMode = "formatted" | "form" | "raw";

let next: { readonly path: string; readonly mode: FileMode } | null = null;

/** The next open of the file at [path] starts in [mode]. */
export function openNextIn(path: string, mode: FileMode): void {
  next = { path, mode };
}

/** The mode in which the file at [path] opens now. */
export function nextModeOf(path: string): FileMode {
  return next?.path === path ? next.mode : "formatted";
}

/** The file at [path] is open, so a later open of it starts to read again. */
export function forgetNextMode(path: string): void {
  if (next?.path === path) next = null;
}
