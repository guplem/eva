import { useEffect, useState, type RefObject } from "react";
import { onTextSource, takeFocusAsk, textSourceOf } from "./text-sources.ts";

/** The name of the widget that wrote the text of the box, or null. */
export function useTextSource(draftKey: string | undefined, box: RefObject<HTMLTextAreaElement | null>): string | null {
  // Who wrote the text that Eva put in the box, such as a widget (#696). A fill also asks for the focus.
  const [source, setSource] = useState(() => (draftKey === undefined ? null : textSourceOf(draftKey)));
  useEffect(() => {
    if (draftKey === undefined) return undefined;
    const follow = (): void => {
      setSource(textSourceOf(draftKey));
      if (!takeFocusAsk(draftKey)) return;
      // After the render of the new text, so the cursor goes to its end.
      requestAnimationFrame(() => {
        const field = box.current;
        if (field === null) return;
        field.focus({ preventScroll: true });
        field.setSelectionRange(field.value.length, field.value.length);
      });
    };
    follow();
    return onTextSource(draftKey, follow);
  }, [draftKey]);
  return source;
}
