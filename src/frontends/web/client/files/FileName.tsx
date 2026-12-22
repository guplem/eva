import type { ReactElement } from "react";
import { nameEnds } from "./file-kinds.ts";
import { dayOf, smartName, type SmartName } from "./smart-names.ts";

/** The smart name of the Appearance setting, or the real name with no date. */
export function shownNameOf(real: string, smart: boolean, options: Parameters<typeof smartName>[1]): SmartName {
  return smart ? smartName(real, options) : { name: real, date: null };
}

/**
 * A name on one line. When it does not fit, the start, the middle or the end gives way to "…", as
 * the Appearance setting says. The open file shows its whole name in the path above.
 */
export function FileName({ shown, spoken }: { readonly shown: SmartName; readonly spoken: string }): ReactElement {
  const { head, tail } = nameEnds(shown.name);
  return (
    <>
      <span className="files-name">
        {/* A flex box splits the name in two words for a screen reader, so it reads the whole name instead. */}
        <span className="visually-hidden">{spoken}</span>
        {/* The isolate keeps the letters in order when a cut at the start turns the box right to left. */}
        <span className="files-name-text" dir="ltr" aria-hidden="true">
          <span className="files-name-head">{head}</span>
          <span className="files-name-tail">{tail}</span>
        </span>
      </span>
      {shown.date !== null && <span className="pill files-date">{dayOf(shown.date)}</span>}
    </>
  );
}
