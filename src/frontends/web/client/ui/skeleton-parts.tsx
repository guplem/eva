/** The grey shapes that every skeleton is made of. The skeleton of a page lives in the folder of its module. */
import type { CSSProperties, ReactElement, ReactNode } from "react";

/**
 * The box of a skeleton. The shapes are hidden from a screen reader, which reads the sentence
 * instead, and they take no focus. A skeleton inside a larger one has no sentence of its own.
 *
 * A skeleton reuses the frame of its page: the same elements and classes, so the page CSS puts
 * each part where the real part goes. Only the content is grey. A part that stands for a real
 * part names it in `data-copies`, and `test/e2e/skeletons.spec.ts` checks that both have one place.
 */
export function Skeleton({
  label,
  className,
  children,
}: {
  readonly label: string | undefined;
  readonly className: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div className={`skeleton ${className}`} aria-busy="true">
      {label !== undefined && (
        <span className="visually-hidden" role="status">
          {label}
        </span>
      )}
      <div className="skeleton-shapes" aria-hidden="true" inert>
        {children}
      </div>
    </div>
  );
}

/** The real part that a skeleton part stands for, and the edges that must match. All four by default. */
export function copies(selector: string, edges?: string): Record<string, string> {
  return edges === undefined ? { "data-copies": selector } : { "data-copies": selector, "data-edges": edges };
}

/** One grey line of text. The width varies, so the lines look like real text. */
export function Line({ width, className = "" }: { readonly width: string; readonly className?: string }): ReactElement {
  const style: CSSProperties = { width };
  return <span className={`skeleton-line ${className}`} style={style} />;
}

/** A grey line one text line high in the font around it, so its box has the height of the real text. */
export function Text({ width }: { readonly width: string }): ReactElement {
  return (
    <span className="skeleton-text">
      <Line width={width} />
    </span>
  );
}

/**
 * A grey word or icon that is not data, such as a menu label. Its content is invisible, so it
 * has the size of the real word. A grey control, such as a button, is the real element with the
 * `skeleton-ghost` class: it takes the exact size of the real control.
 */
export function Ghost({
  className = "",
  children,
}: {
  readonly className?: string;
  readonly children?: ReactNode;
}): ReactElement {
  return <span className={`skeleton-ghost ${className}`}>{children}</span>;
}

const lineWidths = ["72%", "54%", "64%", "46%", "80%", "58%"];

export function widthAt(index: number): string {
  return lineWidths[index % lineWidths.length] ?? "60%";
}

export function indexesOf(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}
