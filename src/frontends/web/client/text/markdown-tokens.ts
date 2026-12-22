/**
 * The pretty raw view of Markdown (#1393): the source text in lines and tokens, in the look of the Sublime
 * Text package MarkdownEditing. The marks stay in the text and only get colours, so a view can draw the
 * tokens over an editor. Joined again, the tokens give back the whole text.
 *
 * The inline rules follow `markdown-inline.ts`, so a text is bold or italic here where the formatted view
 * shows it so. Each rule reads each character a fixed number of times, so a large file stays fast.
 */
import { closesFence, listMarkerPattern, openingFencePattern } from "../../../markdown-fence.ts";
import { bareUrlEnd } from "../../../markdown-inline.ts";
import { languageTokens, maxColouredLength, type CodeToken, type TokenKind } from "./code-view.ts";
import { splitFrontMatter } from "../files/file-paths.ts";

/**
 * The kind of a token. A fenced block and front matter use the kinds of `code-view.ts`. A `link-address`
 * is the inside of the brackets of `[text](address "title")`, which a view can fold.
 */
export type RawTokenKind =
  TokenKind | "marker" | "code" | "link-text" | "link-address" | "link-label" | "url" | "list-marker";

export interface RawToken {
  readonly kind: RawTokenKind;
  readonly text: string;
  readonly strong?: boolean;
  readonly emphasis?: boolean;
  readonly strike?: boolean;
}

/** `code` is a line inside a fenced block, and `fence` is a line that opens or closes one. */
export type RawLineKind = "plain" | "heading" | "quote" | "code" | "fence" | "front-matter" | "rule" | "reference";

export interface RawLine {
  readonly kind: RawLineKind;
  /** The tokens of the line, with its line ending at the end. */
  readonly tokens: readonly RawToken[];
  /** The level of a heading, from 1 to 6. */
  readonly level?: number;
  /** True for a line of a fenced block inside a quote: the line starts with the marks of the quote. */
  readonly quoted?: boolean;
}

interface SourceLine {
  readonly body: string;
  readonly ending: string;
}

const headingPattern = /^([ \t]{0,3})(#{1,6}[ \t]+)/;
const quotePattern = /^(?:[ \t]{0,3}>[ \t]?)+/;
const rulePattern = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const itemPattern = /^([ \t]*)((?:[-*+]|\d{1,9}[.)])[ \t]+)/;
const referencePattern = /^([ \t]{0,3})\[([^\]]+)(\]:)([ \t]*)(\S+)/;

export function markdownLines(text: string): RawLine[] {
  if (text === "") return [];
  if (text.length > maxColouredLength) return [{ kind: "plain", tokens: [{ kind: "plain", text }] }];
  const lines = sourceLines(text);
  const result: RawLine[] = [];
  let index = frontMatter(text, lines, result);
  let inComment = false;
  while (index < lines.length) {
    const line = lines[index] ?? { body: "", ending: "" };
    const quoted = inComment ? "" : (quotePattern.exec(line.body)?.[0] ?? "");
    const fence = inComment ? null : fenceOf(line.body.slice(quoted.length));
    if (fence === null) {
      const parsed = blockLine(line, inComment);
      inComment = parsed.inComment;
      result.push(parsed.line);
      index += 1;
      continue;
    }
    index = fencedBlock(lines, index, quoted, fence, result);
  }
  return result;
}

/**
 * A fenced block from its opening line, as in the formatted view. A block inside a quote keeps the marks of the
 * quote on each line, and a line that leaves the quote ends the block. Gives the next line.
 */
function fencedBlock(
  lines: readonly SourceLine[],
  start: number,
  quoted: string,
  fence: Fence,
  result: RawLine[],
): number {
  const extra = quoted === "" ? {} : { quoted: true };
  const opening = lines[start] ?? { body: "", ending: "" };
  result.push({
    kind: "fence",
    tokens: [marker(quoted), ...fence.tokens, plain(opening.ending)].filter(filled),
    ...extra,
  });
  const prefixes: string[] = [];
  const body: SourceLine[] = [];
  let index = start + 1;
  let closing: SourceLine | undefined;
  for (; index < lines.length; index += 1) {
    const line = lines[index] ?? { body: "", ending: "" };
    const prefix = quoted === "" ? "" : (quotePattern.exec(line.body)?.[0] ?? null);
    if (prefix === null) break;
    const inner = { body: line.body.slice(prefix.length), ending: line.ending };
    if (closesFence(inner.body, fence.run)) {
      closing = inner;
      prefixes.push(prefix);
      index += 1;
      break;
    }
    prefixes.push(prefix);
    body.push(inner);
  }
  const code = codeLines("code", body, languageTokens(fence.language, joinLines(body)));
  code.forEach((line, at) => {
    result.push({ ...line, tokens: [marker(prefixes[at] ?? ""), ...line.tokens].filter(filled), ...extra });
  });
  if (closing !== undefined) {
    const line = markerLine("fence", closing);
    result.push({ ...line, tokens: [marker(prefixes.at(-1) ?? ""), ...line.tokens].filter(filled), ...extra });
  }
  return index;
}

/** A line ends at `\r\n`, `\n` or a lone `\r`, as a text box shows it. */
function sourceLines(text: string): SourceLine[] {
  const lines: SourceLine[] = [];
  const endings = /\r\n?|\n/g;
  let start = 0;
  for (let found = endings.exec(text); found !== null; found = endings.exec(text)) {
    lines.push({ body: text.slice(start, found.index), ending: found[0] });
    start = endings.lastIndex;
  }
  if (start < text.length) lines.push({ body: text.slice(start), ending: "" });
  return lines;
}

function joinLines(lines: readonly SourceLine[]): string {
  return lines.map((line) => line.body + line.ending).join("");
}

const plain = (text: string): RawToken => ({ kind: "plain", text });
const marker = (text: string): RawToken => ({ kind: "marker", text });
const filled = (token: RawToken): boolean => token.text !== "";

function markerLine(kind: RawLineKind, line: SourceLine): RawLine {
  return { kind, tokens: [marker(line.body), plain(line.ending)].filter(filled) };
}

/** The front matter at the top, as the Files page reads it, gets the colours of a config file. Gives the next line. */
function frontMatter(text: string, lines: readonly SourceLine[], result: RawLine[]): number {
  const { frontMatter, body } = splitFrontMatter(text);
  if (frontMatter === null) return 0;
  const length = text.length - body.length;
  let count = 0;
  let read = 0;
  while (read < length) {
    const line = lines[count] ?? { body: "", ending: "\n" };
    read += line.body.length + line.ending.length;
    count += 1;
  }
  const inner = lines.slice(1, count - 1);
  result.push(markerLine("front-matter", lines[0] ?? { body: "", ending: "" }));
  result.push(...codeLines("front-matter", inner, languageTokens("yaml", joinLines(inner))));
  result.push(markerLine("front-matter", lines[count - 1] ?? { body: "", ending: "" }));
  return count;
}

/** Cuts the tokens of a block of code at its lines. A line ending is always plain, so a comment over lines stops at each. */
function codeLines(kind: RawLineKind, lines: readonly SourceLine[], tokens: readonly CodeToken[]): RawLine[] {
  let token = 0;
  let offset = 0;
  const take = (length: number): RawToken[] => {
    const taken: RawToken[] = [];
    let left = length;
    while (left > 0 && token < tokens.length) {
      const current = tokens[token] ?? { kind: "plain", text: "" };
      const part = current.text.slice(offset, offset + left);
      taken.push({ kind: current.kind, text: part });
      left -= part.length;
      offset += part.length;
      if (offset >= current.text.length) {
        token += 1;
        offset = 0;
      }
    }
    return taken;
  };
  return lines.map((line) => {
    const body = take(line.body.length);
    take(line.ending.length);
    return { kind, tokens: [...body, plain(line.ending)].filter(filled) };
  });
}

interface Fence {
  readonly run: string;
  readonly language: string;
  readonly tokens: readonly RawToken[];
}

/** A fence can open on a list item's own line, as in the formatted view. */
function fenceOf(body: string): Fence | null {
  const prefix = listMarkerPattern.exec(body)?.[0] ?? "";
  let start = 0;
  let found = openingFencePattern.exec(body);
  if (found === null && prefix !== "") {
    start = prefix.length;
    found = openingFencePattern.exec(body.slice(start));
  }
  if (found === null) return null;
  const indent = found[1] ?? "";
  const run = found[2] ?? "```";
  const language = found[3] ?? "";
  const spaces = found[0].slice(indent.length + run.length, found[0].length - language.length);
  return {
    run,
    language,
    tokens: [
      start > 0 ? { kind: "list-marker" as const, text: prefix } : plain(""),
      plain(indent),
      marker(run),
      plain(spaces),
      marker(language),
      plain(body.slice(start + found[0].length)),
    ].filter(filled),
  };
}

interface ParsedLine {
  readonly line: RawLine;
  readonly inComment: boolean;
}

/** One line outside a fenced block. An HTML comment can stay open over lines. */
function blockLine(line: SourceLine, inComment: boolean): ParsedLine {
  const ending = plain(line.ending);
  const { body } = line;
  const done = (kind: RawLineKind, tokens: readonly RawToken[], open = false, level?: number): ParsedLine => ({
    line: { kind, tokens: [...tokens, ending].filter(filled), ...(level === undefined ? {} : { level }) },
    inComment: open,
  });
  if (inComment) {
    const end = body.indexOf("-->");
    if (end === -1) return done("plain", [{ kind: "comment", text: body }], true);
    const rest = inline(body.slice(end + 3), false);
    return done("plain", [{ kind: "comment", text: body.slice(0, end + 3) }, ...rest.tokens], rest.inComment);
  }
  const reference = referencePattern.exec(body);
  if (reference !== null) {
    return done("reference", [
      plain(reference[1] ?? ""),
      marker("["),
      { kind: "link-label", text: reference[2] ?? "" },
      marker(reference[3] ?? ""),
      plain(reference[4] ?? ""),
      { kind: "url", text: reference[5] ?? "" },
      plain(body.slice(reference[0].length)),
    ]);
  }
  if (rulePattern.test(body)) return done("rule", [marker(body)]);
  const heading = headingPattern.exec(body);
  if (heading !== null) {
    const opening = heading[0];
    const { content, closing, trailing } = headingParts(body.slice(opening.length));
    const rest = inline(content, false);
    return done(
      "heading",
      [plain(heading[1] ?? ""), marker(heading[2] ?? ""), ...rest.tokens, marker(closing), plain(trailing)],
      rest.inComment,
      (heading[2] ?? "#").trimEnd().length,
    );
  }
  const quote = quotePattern.exec(body);
  const quoted = quote?.[0] ?? "";
  const afterQuote = body.slice(quoted.length);
  const item = itemPattern.exec(afterQuote);
  const lead: RawToken[] = [marker(quoted)];
  if (item !== null && !rulePattern.test(afterQuote)) {
    lead.push(plain(item[1] ?? ""), { kind: "list-marker", text: item[2] ?? "" });
  }
  const text = afterQuote.slice(item === null ? 0 : item[0].length);
  const trimmed = body.trim();
  const tableRow = trimmed.length > 1 && trimmed.startsWith("|") && trimmed.endsWith("|");
  const rest = inline(text, tableRow);
  return done(quote === null ? "plain" : "quote", [...lead, ...rest.tokens], rest.inComment);
}

/** A heading may end with a run of `#` after a space, which is no part of its text. */
function headingParts(text: string): { content: string; closing: string; trailing: string } {
  let end = text.length;
  while (end > 0 && isBlank(text.charAt(end - 1))) end -= 1;
  let hashes = end;
  while (hashes > 0 && text.charAt(hashes - 1) === "#") hashes -= 1;
  if (hashes === end || hashes === 0 || !isBlank(text.charAt(hashes - 1))) {
    return { content: text.slice(0, end), closing: "", trailing: text.slice(end) };
  }
  let start = hashes;
  while (start > 0 && isBlank(text.charAt(start - 1))) start -= 1;
  return { content: text.slice(0, start), closing: text.slice(start, end), trailing: text.slice(end) };
}

function isBlank(character: string): boolean {
  return character === " " || character === "\t";
}

/** Stands for a code span, a link or a tag while emphasis runs, as the held marker of `markdown-inline.ts` does. */
const held = "\uE000";
const strongFlag = 1;
const emphasisFlag = 2;
const strikeFlag = 4;

const autolinkPattern = /<(https?:\/\/[^\s<>]+)>/y;
const tagPattern = /<\/?[A-Za-z][\w:.-]*(?:\s[^<>]*)?\/?>/y;
const bareUrlPattern = /https?:\/\/[^\s<>"`]+/y;
/** One level of brackets in the address, then an optional title, as CommonMark allows. */
const addressPattern = /(?:[^()\s]|\([^()\s]*\))*(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*\)/y;

/**
 * The tokens of the inline text of one line. Code spans, links, addresses and tags are read first and
 * held, so a mark inside them is no emphasis. Emphasis then runs over the rest, as in the formatted view.
 */
function inline(text: string, tableRow: boolean): { tokens: RawToken[]; inComment: boolean } {
  const atoms = new Map<number, readonly RawToken[]>();
  const flat: string[] = [];
  let flatLength = 0;
  let inComment = false;
  let plainStart = 0;
  const closeBracket = nextOf(text, "]");
  const openBracket = nextOf(text, "[");
  // Each `]` that starts no address. Many `[` find the same `]`, so its address is read only once.
  const noAddress = new Set<number>();
  const codeClose = codeSpanCloses(text);
  const hold = (start: number, end: number, tokens: readonly RawToken[]): number => {
    flat.push(text.slice(plainStart, start));
    flatLength += start - plainStart;
    atoms.set(flatLength, tokens.filter(filled));
    flat.push(held);
    flatLength += 1;
    plainStart = end;
    return end;
  };
  let index = 0;
  while (index < text.length) {
    const character = text.charAt(index);
    if (character === "`") {
      const run = runLength(text, index, "`");
      const close = codeClose.get(index);
      index =
        close === undefined
          ? index + run
          : hold(index, close + run, [{ kind: "code", text: text.slice(index, close + run) }]);
    } else if (character === "<") {
      index = angle(text, index, hold, () => (inComment = true));
    } else if (
      character === "[" &&
      text.charAt(index + 1) === "[" &&
      isWikiLink(index, closeBracket, openBracket, text)
    ) {
      index = wikiLink(text, index, closeBracket, hold);
    } else if (character === "[" || (character === "!" && text.charAt(index + 1) === "[")) {
      index = link(text, index, { closeBracket, noAddress }, hold);
    } else if (character === "h" && !/[A-Za-z\d]/.test(text.charAt(index - 1))) {
      index = bareUrl(text, index, hold);
    } else if (character === "|" && tableRow) {
      index = hold(index, index + 1, [marker("|")]);
    } else {
      index += 1;
    }
  }
  flat.push(text.slice(plainStart));
  const source = flat.join("");
  const flags = new Uint8Array(source.length);
  const markers = new Uint8Array(source.length);
  emphasize(source, flags, markers);
  return { tokens: emit(source, atoms, flags, markers), inComment };
}

type Hold = (start: number, end: number, tokens: readonly RawToken[]) => number;

/** An HTML comment, an autolink or a tag. A comment with no end runs to the end of the line and stays open. */
function angle(text: string, index: number, hold: Hold, openComment: () => void): number {
  if (text.startsWith("<!--", index)) {
    const end = text.indexOf("-->", index + 4);
    if (end === -1) {
      openComment();
      return hold(index, text.length, [{ kind: "comment", text: text.slice(index) }]);
    }
    return hold(index, end + 3, [{ kind: "comment", text: text.slice(index, end + 3) }]);
  }
  autolinkPattern.lastIndex = index;
  const autolink = autolinkPattern.exec(text);
  if (autolink !== null) {
    const end = index + autolink[0].length;
    return hold(index, end, [marker("<"), { kind: "url", text: autolink[1] ?? "" }, marker(">")]);
  }
  tagPattern.lastIndex = index;
  const tag = tagPattern.exec(text);
  if (tag === null) return index + 1;
  return hold(index, index + tag[0].length, [{ kind: "tag", text: tag[0] }]);
}

/** `[[Note]]` or `[[Note|label]]`, as the backlinks of the Files page read it: no bracket inside. */
function isWikiLink(index: number, closeBracket: Int32Array, openBracket: Int32Array, text: string): boolean {
  const close = closeBracket[index + 2] ?? -1;
  if (close <= index + 2 || text.charAt(close + 1) !== "]") return false;
  const inner = openBracket[index + 2] ?? -1;
  return inner === -1 || inner > close;
}

/** The name of a wiki link has the colour of a link, and its brackets are dim. */
function wikiLink(text: string, index: number, closeBracket: Int32Array, hold: Hold): number {
  const close = closeBracket[index + 2] ?? index + 2;
  const inside = text.slice(index + 2, close);
  const pipe = inside.indexOf("|");
  const name = pipe === -1 ? inside : inside.slice(0, pipe);
  const label = pipe === -1 ? [] : [marker("|"), { kind: "link-text" as const, text: inside.slice(pipe + 1) }];
  return hold(index, close + 2, [marker("[["), { kind: "link-text", text: name }, ...label, marker("]]")]);
}

interface Brackets {
  readonly closeBracket: Int32Array;
  readonly noAddress: Set<number>;
}

/** `[text](address "title")`, `![alt](address)` or `[text][label]`. A bracket that starts no link stays text. */
function link(text: string, index: number, { closeBracket, noAddress }: Brackets, hold: Hold): number {
  const open = text.charAt(index) === "!" ? index + 1 : index;
  const close = closeBracket[open + 1] ?? -1;
  if (close <= open + 1) return index + 1;
  const opening = marker(text.slice(index, open + 1));
  const label = { kind: "link-text" as const, text: text.slice(open + 1, close) };
  const after = text.charAt(close + 1);
  if (after === "(") {
    if (noAddress.has(close)) return index + 1;
    addressPattern.lastIndex = close + 2;
    const address = addressPattern.exec(text);
    if (address === null) {
      noAddress.add(close);
      return index + 1;
    }
    const end = close + 2 + address[0].length;
    return hold(index, end, [
      opening,
      label,
      marker("]("),
      { kind: "link-address", text: text.slice(close + 2, end - 1) },
      marker(")"),
    ]);
  }
  if (after === "[") {
    const end = closeBracket[close + 2] ?? -1;
    if (end === -1) return index + 1;
    return hold(index, end + 1, [
      opening,
      label,
      marker("]["),
      { kind: "link-label", text: text.slice(close + 2, end) },
      marker("]"),
    ]);
  }
  return index + 1;
}

/** A bare address gives back the punctuation of its sentence, as in the formatted view. */
function bareUrl(text: string, index: number, hold: Hold): number {
  bareUrlPattern.lastIndex = index;
  const found = bareUrlPattern.exec(text);
  if (found === null) return index + 1;
  const url = found[0].slice(0, bareUrlEnd(found[0]));
  // The formatted view also keeps the whole run as text. A scan from each character of the run would be quadratic.
  if (!/^https?:\/\/[^/?#]/.test(url)) return index + found[0].length;
  return hold(index, index + url.length, [{ kind: "url", text: url }]);
}

/** For each position, the position of the next `character` from there, or -1. */
function nextOf(text: string, character: string): Int32Array {
  const next = new Int32Array(text.length + 2).fill(-1);
  for (let index = text.length - 1; index >= 0; index -= 1) {
    next[index] = text.charAt(index) === character ? index : (next[index + 1] ?? -1);
  }
  return next;
}

function runLength(text: string, start: number, character: string): number {
  let end = start;
  while (text.charAt(end) === character) end += 1;
  return end - start;
}

/** As in CommonMark, a run of backticks opens a code span that the next run of the same length closes. */
function codeSpanCloses(text: string): Map<number, number> {
  const runs: { start: number; length: number }[] = [];
  for (let index = text.indexOf("`"); index !== -1;) {
    const length = runLength(text, index, "`");
    runs.push({ start: index, length });
    index = text.indexOf("`", index + length);
  }
  const closes = new Map<number, number>();
  const used = new Set<number>();
  const nextOfLength = new Map<number, number>();
  const nextRun: (number | undefined)[] = [];
  for (let run = runs.length - 1; run >= 0; run -= 1) {
    const { length } = runs[run] ?? { length: 0 };
    nextRun[run] = nextOfLength.get(length);
    nextOfLength.set(length, run);
  }
  for (let run = 0; run < runs.length; run += 1) {
    if (used.has(run)) continue;
    const close = nextRun[run];
    if (close === undefined) continue;
    closes.set(runs[run]?.start ?? 0, runs[close]?.start ?? 0);
    // The runs between belong to the span.
    for (let inner = run + 1; inner <= close; inner += 1) used.add(inner);
    run = close;
  }
  return closes;
}

interface Delimiter {
  readonly mark: string;
  readonly flag: number;
  /** A flanking rule, as in `markdown-inline.ts`: underscores and single stars do not open inside a word. */
  readonly wordBound: boolean;
}

/** The order of `markdown-inline.ts`: bold, strike, then italic. `__` is bold too, as in CommonMark. */
const delimiters: readonly Delimiter[] = [
  { mark: "**", flag: strongFlag, wordBound: false },
  { mark: "__", flag: strongFlag, wordBound: true },
  { mark: "~~", flag: strikeFlag, wordBound: false },
  { mark: "*", flag: emphasisFlag, wordBound: true },
  { mark: "_", flag: emphasisFlag, wordBound: true },
];

const isSpace = (character: string): boolean => /\s/.test(character);
const isWord = (character: string): boolean => /\w/.test(character);

/**
 * Runs each delimiter over the whole line in turn, as the patterns of `markdown-inline.ts` do. Each opening mark
 * pairs with the first closing mark after it, as a lazy pattern does. A pair that crosses a pair of an earlier
 * delimiter stays text: the formatted view keeps such marks literal, so its tags nest. The closing marks are
 * found once, and the pairs of one delimiter never overlap, so each delimiter reads the line a fixed number of times.
 */
function emphasize(source: string, flags: Uint8Array, markers: Uint8Array): void {
  const length = source.length;
  // The innermost pair around each character, or 0 for none. Two marks nest when they lie in the same pair.
  const region = new Int32Array(length);
  let regions = 0;
  for (const delimiter of delimiters) {
    const { mark, wordBound } = delimiter;
    const single = mark.charAt(0);
    // The mark of an earlier pair is a tag in the formatted view by now, so it reads as the end of a tag.
    const at = (position: number): string =>
      position < 0 || position >= length ? "" : markers[position] === 1 ? ">" : source.charAt(position);
    const free = (position: number): boolean =>
      source.startsWith(mark, position) && markers[position] !== 1 && markers[position + mark.length - 1] !== 1;
    const opens = (position: number): boolean => {
      const before = at(position - 1);
      const after = at(position + mark.length);
      if (after === "" || isSpace(after) || (wordBound && after === single)) return false;
      return !wordBound || !(isWord(before) || before === single);
    };
    const closes = (position: number): boolean => {
      const before = at(position - 1);
      const after = at(position + mark.length);
      if (before === "" || isSpace(before) || (wordBound && before === single)) return false;
      return !wordBound || !(isWord(after) || after === single);
    };
    const closers: number[] = [];
    for (let position = 0; position + mark.length <= length; position += 1) {
      if (free(position) && closes(position)) closers.push(position);
    }
    const pairs: [number, number][] = [];
    let next = 0;
    let position = 0;
    while (position < length) {
      if (!free(position) || !opens(position)) {
        position += 1;
        continue;
      }
      while (next < closers.length && (closers[next] ?? 0) < position + mark.length + 1) next += 1;
      const close = closers[next];
      if (close === undefined) break;
      if (region[position] === region[close]) pairs.push([position, close]);
      position = close + mark.length;
    }
    for (const [open, close] of pairs) {
      regions += 1;
      const outer = region[open];
      for (let inside = open + mark.length; inside < close; inside += 1) {
        flags[inside] = (flags[inside] ?? 0) | delimiter.flag;
        if (region[inside] === outer) region[inside] = regions;
      }
      markers.fill(1, open, open + mark.length);
      markers.fill(1, close, close + mark.length);
    }
  }
}

/** Joins the characters into tokens, and puts the held parts back with the emphasis around them. */
function emit(
  source: string,
  atoms: ReadonlyMap<number, readonly RawToken[]>,
  flags: Uint8Array,
  markers: Uint8Array,
): RawToken[] {
  const tokens: RawToken[] = [];
  const push = (token: RawToken): void => {
    const last = tokens.at(-1);
    if (
      last?.kind === token.kind &&
      last.strong === token.strong &&
      last.emphasis === token.emphasis &&
      last.strike === token.strike
    ) {
      tokens[tokens.length - 1] = { ...last, text: last.text + token.text };
    } else tokens.push(token);
  };
  let start = 0;
  const flush = (end: number): void => {
    if (end > start)
      push(styled(markers[start] === 1 ? "marker" : "plain", source.slice(start, end), flags[start] ?? 0));
  };
  for (let index = 0; index < source.length; index += 1) {
    const atom = atoms.get(index);
    if (atom !== undefined) {
      flush(index);
      for (const token of atom) push(styled(token.kind, token.text, flags[index] ?? 0));
      start = index + 1;
    } else if (index > start && (flags[index] !== flags[start] || markers[index] !== markers[start])) {
      flush(index);
      start = index;
    }
  }
  flush(source.length);
  return tokens;
}

function styled(kind: RawTokenKind, text: string, flag: number): RawToken {
  return {
    kind,
    text,
    ...((flag & strongFlag) === 0 ? {} : { strong: true }),
    ...((flag & emphasisFlag) === 0 ? {} : { emphasis: true }),
    ...((flag & strikeFlag) === 0 ? {} : { strike: true }),
  };
}
