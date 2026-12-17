import {
  useCallback,
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentPropsWithRef,
  type ReactElement,
  type Ref,
} from "react";
import { viewOf } from "./code-view.ts";
import { markdownLines } from "./markdown-tokens.ts";
import { RawLineView, codeNodes } from "./RawText.tsx";
import { layerProperties, scrollbarRoom } from "./raw-view.ts";

/** Past this size, the colours follow the typing a little later, so each key press stays fast. */
const slowText = 50_000;

export type RawEditorProps = Omit<ComponentPropsWithRef<"textarea">, "value"> & {
  readonly value: string;
  /** The grammar comes from the path: a `.md` path colours Markdown, any other the code of its extension. */
  readonly path: string;
  /**
   * "mono" draws bold and italic in their own faces, which keep the width of each glyph only in a monospaced
   * font. "proportional", the default, draws them in a way that keeps the widths of any font.
   */
  readonly typeface?: "mono" | "proportional";
  /** The class of the wrapper, which takes the place of the textarea in the layout. */
  readonly wrapperClassName?: string;
};

/**
 * The editable pretty raw view (#1393). A real textarea with clear text lies over a layer that draws the same
 * text in colour. The browser keeps all of its own editing: the phone keyboard, input methods, undo,
 * selection and `insertText`. The layer copies each property of the textarea that moves a glyph, so it
 * follows any size and font that the textarea gets. It cannot hide a character, so a link address is only dim.
 */
export function RawEditor({
  value,
  path,
  typeface = "proportional",
  wrapperClassName,
  ref,
  onScroll,
  ...props
}: RawEditorProps): ReactElement {
  const input = useRef<HTMLTextAreaElement | null>(null);
  const layer = useRef<HTMLPreElement | null>(null);
  const deferred = useDeferredValue(value);
  const shown = value.length > slowText ? deferred : value;
  const markdown = viewOf(path) === "markdown";
  const nodes = useMemo(
    () =>
      markdown
        ? markdownLines(shown).map((line, index) => <RawLineView key={index} line={line} foldLinks={false} />)
        : codeNodes(path, shown),
    [markdown, path, shown],
  );
  const follow = useCallback(() => {
    const area = input.current;
    const over = layer.current;
    if (area === null || over === null) return;
    copyLayout(area, over);
    over.scrollTop = area.scrollTop;
    over.scrollLeft = area.scrollLeft;
  }, []);
  // Every render can change a class of the textarea, so the layer reads its style again before the paint.
  useLayoutEffect(follow);
  useLayoutEffect(() => {
    const area = input.current;
    if (area === null) return;
    const observer = new ResizeObserver(follow);
    observer.observe(area);
    return () => observer.disconnect();
  }, [follow]);
  const setInput = useCallback(
    (element: HTMLTextAreaElement | null) => {
      input.current = element;
      const cleanup = assignRef(ref, element);
      return () => {
        input.current = null;
        cleanup();
      };
    },
    [ref],
  );
  const classes = ["raw-editor", `raw-${typeface}`, shown === value ? "" : "raw-stale", wrapperClassName ?? ""];
  return (
    <div className={classes.filter((name) => name !== "").join(" ")}>
      <textarea
        {...props}
        ref={setInput}
        value={value}
        className={props.className === undefined ? "raw-editor-input" : `raw-editor-input ${props.className}`}
        onScroll={(event) => {
          follow();
          onScroll?.(event);
        }}
      />
      <pre ref={layer} className={markdown ? "raw-editor-layer raw-text" : "raw-editor-layer"} aria-hidden="true">
        <code>
          {nodes}
          {/* A textarea shows an empty line after a final line break, so the layer needs one too. */}
          {(shown === "" || shown.endsWith("\n") || shown.endsWith("\r")) && <span className="raw-line"> </span>}
        </code>
      </pre>
    </div>
  );
}

/** Gives the textarea to the ref of the caller, and the way to take it back, as React 19 does for a ref prop. */
function assignRef<T>(ref: Ref<T> | undefined, value: T | null): () => void {
  if (typeof ref === "function") {
    const cleanup = ref(value);
    return typeof cleanup === "function" ? cleanup : () => ref(null);
  }
  if (ref === null || ref === undefined) return () => undefined;
  ref.current = value;
  return () => {
    ref.current = null;
  };
}

/** The layer sits in the grid cell of the textarea, so only the space inside the border box needs a copy. */
function copyLayout(area: HTMLTextAreaElement, over: HTMLPreElement): void {
  const style = getComputedStyle(area);
  for (const name of layerProperties) over.style.setProperty(name, style.getPropertyValue(name));
  const width = (name: string): number => Number.parseFloat(style.getPropertyValue(name)) || 0;
  const room = scrollbarRoom(area, {
    left: width("border-left-width"),
    right: width("border-right-width"),
    top: width("border-top-width"),
    bottom: width("border-bottom-width"),
  });
  over.style.paddingRight = `${String(width("padding-right") + room.right)}px`;
  over.style.paddingBottom = `${String(width("padding-bottom") + room.bottom)}px`;
}
