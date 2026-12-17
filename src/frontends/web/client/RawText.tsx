import { useMemo, useState, type ReactElement, type ReactNode } from "react";
import { codeTokens, viewOf } from "./code-view.ts";
import { markdownLines, type RawLine, type RawToken } from "./markdown-tokens.ts";
import { rawLineClass, rawTokenClass } from "./raw-view.ts";

/**
 * The pretty raw view (#1393): the source text with the colours of its syntax. A Markdown file keeps its
 * marks, in the look of the Sublime Text package MarkdownEditing. Any other file shows as code, as the
 * Files page always did. Every token is a text node, so no text of the file ever becomes HTML.
 */
export function RawText({
  path,
  text,
  className = "",
  wrap = false,
  foldLinks = false,
}: {
  /** The grammar comes from the path: a `.md` path shows Markdown, any other the code of its extension. */
  readonly path: string;
  readonly text: string;
  readonly className?: string;
  /** Breaks a long line to fit the width. */
  readonly wrap?: boolean;
  /** Shows each link address as a small `…` button, which shows the address on a tap. */
  readonly foldLinks?: boolean;
}): ReactElement {
  const markdown = viewOf(path) === "markdown";
  const lines = useMemo(() => (markdown ? markdownLines(text) : null), [markdown, text]);
  const classes = [className, wrap ? "wrap" : "", markdown ? "raw-text" : ""].filter((name) => name !== "").join(" ");
  return (
    <pre className={classes}>
      <code>
        {lines === null
          ? codeNodes(path, text)
          : lines.map((line, index) => <RawLineView key={index} line={line} foldLinks={foldLinks} />)}
      </code>
    </pre>
  );
}

/** The tokens of a code file, as `RawEditor` draws them too. */
export function codeNodes(path: string, text: string): ReactNode[] {
  return codeTokens(path, text).map((token, index) =>
    token.kind === "plain" ? (
      token.text
    ) : (
      <span key={index} className={`code-${token.kind}`}>
        {token.text}
      </span>
    ),
  );
}

/** One line of Markdown. Each line is a block, so a code block and a quote take the whole width. */
export function RawLineView({
  line,
  foldLinks,
}: {
  readonly line: RawLine;
  readonly foldLinks: boolean;
}): ReactElement {
  return (
    <span className={rawLineClass(line)}>
      {line.tokens.map((token, index) =>
        foldLinks && token.kind === "link-address" ? (
          <FoldedAddress key={index} token={token} />
        ) : (
          tokenNode(token, index)
        ),
      )}
    </span>
  );
}

function tokenNode(token: RawToken, index: number): ReactNode {
  const className = rawTokenClass(token);
  return className === undefined ? (
    token.text
  ) : (
    <span key={index} className={className}>
      {token.text}
    </span>
  );
}

/**
 * A link address that shows as `…` until a tap, as in MarkdownEditing. While it is folded, the source stays in the
 * page as hidden text, and the button takes no selection, so a copy of the view gives the real source. An open
 * address is the source itself, as text that a person can select. A click that selects nothing folds it again.
 * The button is a span: a browser lays out a real button as one box, so a long address would move the rest of its
 * line to a new row.
 */
function FoldedAddress({ token }: { readonly token: RawToken }): ReactElement {
  const [open, setOpen] = useState(false);
  if (open) {
    // Chromium starts no drag selection inside a focusable element, so the open address is not a button.
    return (
      <span className={rawTokenClass(token)}>
        <span
          className="raw-fold-open"
          data-tooltip="Hide the address"
          onClick={(event) => {
            // A drag that selects the address ends in a click too. It must not fold what the person selects.
            if (!selectsInside(event.currentTarget)) setOpen(false);
          }}
        >
          {token.text}
        </span>
      </span>
    );
  }
  return (
    <span className={rawTokenClass(token)}>
      <span
        role="button"
        tabIndex={0}
        className="raw-fold"
        aria-expanded="false"
        aria-label="Show the address"
        data-tooltip="Show the address"
        onClick={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          setOpen(true);
        }}
      >
        …
      </span>
      <span className="raw-fold-source" aria-hidden="true">
        {token.text}
      </span>
    </span>
  );
}

function selectsInside(element: Element): boolean {
  const selection = window.getSelection();
  return selection !== null && !selection.isCollapsed && selection.containsNode(element, true);
}
