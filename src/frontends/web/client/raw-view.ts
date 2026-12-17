/**
 * The parts that `RawText` and `RawEditor` share (#1393): the class of each token and line, and what the
 * coloured layer of the editor copies from its textarea. The layer and the textarea must put each glyph on
 * the same pixel, so the layer copies every property that moves a glyph.
 */
import type { RawLine, RawToken, RawTokenKind } from "./markdown-tokens.ts";

/** The kinds of code keep the `code-*` classes of the Files page. `code` is a code span, apart from a code line. */
const kindClass: Readonly<Record<RawTokenKind, string>> = {
  plain: "",
  comment: "code-comment",
  string: "code-string",
  number: "code-number",
  keyword: "code-keyword",
  key: "code-key",
  tag: "code-tag",
  marker: "raw-marker",
  code: "raw-code-span",
  "link-text": "raw-link-text",
  "link-address": "raw-link-address",
  "link-label": "raw-link-label",
  url: "raw-url",
  "list-marker": "raw-list-marker",
};

/** The class of a token, or undefined for plain text with no emphasis. */
export function rawTokenClass(token: RawToken): string | undefined {
  const names = [
    kindClass[token.kind],
    token.strong === true ? "raw-strong" : "",
    token.emphasis === true ? "raw-emphasis" : "",
    token.strike === true ? "raw-strike" : "",
  ].filter((name) => name !== "");
  return names.length === 0 ? undefined : names.join(" ");
}

export function rawLineClass(line: RawLine): string {
  const names = [
    "raw-line",
    line.kind === "plain" ? "" : `raw-${line.kind}`,
    line.quoted === true ? "raw-in-quote" : "",
  ];
  return names.filter((name) => name !== "").join(" ");
}

/** The computed properties of the textarea that the layer takes, by their CSS names. */
export const layerProperties: readonly string[] = [
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "font-stretch",
  "font-kerning",
  "font-feature-settings",
  "font-variation-settings",
  "font-variant-ligatures",
  "font-optical-sizing",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "text-indent",
  "text-align",
  "text-transform",
  "text-rendering",
  "tab-size",
  "white-space",
  "overflow-wrap",
  "word-break",
  "hyphens",
  "direction",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
];

interface ElementBox {
  readonly offsetWidth: number;
  readonly clientWidth: number;
  readonly offsetHeight: number;
  readonly clientHeight: number;
}

interface Borders {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** The width of the textarea's scrollbars, between its border and its padding. An overlay scrollbar takes none. */
export function scrollbarRoom(box: ElementBox, borders: Borders): { right: number; bottom: number } {
  return {
    right: Math.max(0, box.offsetWidth - box.clientWidth - borders.left - borders.right),
    bottom: Math.max(0, box.offsetHeight - box.clientHeight - borders.top - borders.bottom),
  };
}
