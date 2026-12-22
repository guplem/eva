import { useEffect, useRef, useState, type RefObject } from "react";
import { unsentTexts } from "./page-unsent-texts.ts";
import { clearTextSource } from "./text-sources.ts";

/** The text of the message box and its cursor. The text follows the unsent text of the chat. */
export function useUnsentText(
  draftKey: string | undefined,
  summary: string | null,
): {
  readonly text: string;
  readonly typed: RefObject<string>;
  readonly caret: RefObject<{ start: number; end: number } | null>;
  readonly touched: RefObject<boolean>;
  readonly setText: (value: string) => void;
} {
  const [text, setTypedText] = useState(
    () => (draftKey === undefined ? undefined : unsentTexts.find(draftKey)) ?? summary ?? "",
  );
  // A send awaits the core, so its failure reads the text typed since then here, not from its closure.
  const typed = useRef(text);
  /** Where the person last put the cursor, or null when they did not, as in a draft that came back. */
  const caret = useRef<{ start: number; end: number } | null>(null);
  /** True once the person typed or tapped in the box since Eva last set its text. */
  const touched = useRef(false);
  const setText = (value: string): void => {
    // A cleared summary stays cleared: without the entry, the box would start with the summary again.
    if (draftKey !== undefined) unsentTexts.set(draftKey, value, summary !== null);
    // The text of a widget is gone once the person sends it or clears it, and so is its source.
    if (draftKey !== undefined && value.trim() === "") clearTextSource(draftKey);
    typed.current = value;
    setTypedText(value);
    // A new text makes the old cursor wrong, until the person types or taps again.
    caret.current = null;
    touched.current = false;
  };
  // A failed send of a box that is gone restores its text to the store, so this box follows the store.
  useEffect(() => {
    if (draftKey === undefined) return;
    const follow = (): void => {
      const stored = unsentTexts.find(draftKey) ?? summary ?? "";
      // The store also tells the box of its own changes. Only another text makes the cursor wrong.
      if (stored !== typed.current) {
        caret.current = null;
        touched.current = false;
      }
      typed.current = stored;
      setTypedText(stored);
    };
    follow();
    return unsentTexts.subscribe(draftKey, follow);
  }, [draftKey, summary]);
  return { text, typed, caret, touched, setText };
}
