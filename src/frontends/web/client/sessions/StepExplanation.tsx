/**
 * The plain-words explanation of a step from the cheapest model (#963). The step dialog and the
 * permission card both show it in an Explanation tab (#1324).
 */
import { useMemo, type ReactElement } from "react";
import { MarkdownBody } from "../text/MarkdownBody.tsx";
import { toWebHtml } from "../text/web-format.ts";

export type Explanation = "idle" | "loading" | { readonly text: string } | { readonly failed: string };

/** A placeholder while the model works, then the text, or the reason it failed. */
export function ExplanationPanel({
  state,
  rows,
  onRetry,
}: {
  readonly state: Explanation;
  /** The lines of the placeholder, so the box keeps its size when the text comes. */
  readonly rows: number;
  readonly onRetry: () => void;
}): ReactElement {
  const html = useMemo(() => (typeof state === "object" && "text" in state ? toWebHtml(state.text) : ""), [state]);
  if (typeof state === "object" && "text" in state) {
    return <MarkdownBody html={html} className="answer-body step-explanation" copy={false} />;
  }
  if (typeof state === "object") {
    return (
      <div role="status" className="callout warning">
        <p>Eva could not explain the step: {state.failed}</p>
        <button className="ghost" onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  }
  return (
    <div className="explanation-skeleton" role="status" aria-label="Eva explains the step.">
      {Array.from({ length: rows }, (_, index) => (
        <span key={index} className="skeleton-line" />
      ))}
    </div>
  );
}
