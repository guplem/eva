/**
 * Turns an answer's Markdown into Telegram rich messages (Bot API `sendRichMessage`). Rich
 * Markdown follows GitHub Markdown, so headings, lists, task lists and tables show as they are.
 * It also reads some syntax that GitHub Markdown has not: `$x$` math, `==marked==`, `||spoiler||`
 * and Telegram's own HTML tags. An escape keeps that text plain, as the person sees it on the web.
 * A code block and inline code stay verbatim.
 */
import { closesFence, listMarkerPattern, openingFencePattern } from "../markdown-fence.ts";
import { splitText } from "./telegram-format.ts";

/**
 * Telegram takes up to 32768 characters and 500 blocks in one rich message. Each part stays
 * below both with room to spare, because Eva only estimates how Telegram counts.
 */
export const richCharacterLimit = 30_000;
export const richBlockLimit = 450;

/** One rich message of an answer: the escaped rich Markdown, and the plain Markdown for the classic fallback. */
export interface RichPart {
  readonly rich: string;
  readonly markdown: string;
}

/** A piece that stays whole in one message: a code block, a table, or one line. */
interface Unit {
  readonly rich: string;
  readonly markdown: string;
  readonly blocks: number;
  readonly kind: "code" | "table" | "line";
}

interface Limits {
  readonly characters: number;
  readonly blocks: number;
}

const tableRowPattern = /^\s*\|.*\|\s*$/;
const tableSeparatorPattern = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
/** Quote markers and a list marker, which a fence can follow on its own line. */
const containerPattern = /^((?:[ \t]*>[ \t]?)*)([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)?/;
const quotePrefixPattern = /^(?:[ \t]*>[ \t]?)+/;
/** A line of an indented code block: four spaces or a tab. */
const indentedCodePattern = /^(?: {4}|\t)\s*\S/;
/** A tag of the exact shape that rich Markdown shows as format, such as `<b>`, `</b>` or `<br/>`. */
const keptTagPattern = /^<(\/?)([a-z]+)>|^<(br)\s?\/>/i;
/** The HTML tags of rich Markdown that GitHub Markdown also shows as format. Every other tag stays text. */
const keptTags = new Set([
  "b",
  "strong",
  "i",
  "em",
  "u",
  "ins",
  "s",
  "del",
  "sub",
  "sup",
  "mark",
  "br",
  "details",
  "summary",
]);
/** The named entities that Telegram takes; another one stays text. */
const keptEntities = new Set([
  "lt",
  "gt",
  "amp",
  "quot",
  "apos",
  "nbsp",
  "hellip",
  "mdash",
  "ndash",
  "lsquo",
  "rsquo",
  "ldquo",
  "rdquo",
]);
const punctuationPattern = /[!-/:-@[-`{-~]/;
const defaultLimits: Limits = { characters: richCharacterLimit, blocks: richBlockLimit };

/** A heading and a task list item: lines that the classic HTML shows badly, as a table. */
const headingPattern = /^ {0,3}#{1,6}(?:\s|$)/;
const taskPattern = /^\s*(?:[-*+]|\d{1,9}[.)])\s+\[[ xX]\](?:\s|$)/;

/**
 * True when rich Markdown shows the answer better than classic HTML: it has a table, a heading
 * or a task list outside code. Any other answer goes the classic, proven way.
 */
export function needsRich(markdown: string): boolean {
  return unitsOf(markdown, defaultLimits).some(
    (unit) =>
      unit.kind === "table" ||
      (unit.kind === "line" && (headingPattern.test(unit.markdown) || taskPattern.test(unit.markdown))),
  );
}

/** Splits an answer into rich messages at block borders. A long code block or table goes in parts that each stay valid. */
export function toRichParts(markdown: string, limits: Limits = defaultLimits): RichPart[] {
  const parts: RichPart[] = [];
  let current: Unit[] = [];
  let characters = 0;
  let blocks = 0;
  const flush = (): void => {
    if (current.length === 0) return;
    parts.push({
      rich: current.map((unit) => unit.rich).join("\n"),
      markdown: current.map((unit) => unit.markdown).join("\n"),
    });
    current = [];
    characters = 0;
    blocks = 0;
  };
  for (const unit of unitsOf(markdown, limits)) {
    const added = current.length === 0 ? unit.rich.length : characters + 1 + unit.rich.length;
    if (current.length > 0 && (added > limits.characters || blocks + unit.blocks > limits.blocks)) flush();
    characters = current.length === 0 ? unit.rich.length : characters + 1 + unit.rich.length;
    blocks += unit.blocks;
    current.push(unit);
  }
  flush();
  return parts.length === 0 ? [{ rich: "", markdown: "" }] : parts;
}

function unitsOf(markdown: string, limits: Limits): Unit[] {
  const lines = markdown.split("\n");
  const units: Unit[] = [];
  let index = 0;
  let inList = false;
  let afterBlank = true;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    const fence = fenceOf(line);
    if (fence !== null) {
      index = fenceUnits(lines, index, fence, limits, units);
      afterBlank = false;
      continue;
    }
    const blank = line.trim().length === 0;
    if (!blank && listMarkerPattern.test(line)) inList = true;
    else if (!blank && !/^\s/.test(line)) inList = false;
    if (afterBlank && !inList && indentedCodePattern.test(line)) {
      // An indented code block runs until a line that is neither indented nor blank.
      while (index < lines.length && /^(?: {4}|\t)|^\s*$/.test(lines[index] ?? "")) {
        const code = lines[index] ?? "";
        units.push({ rich: code, markdown: code, blocks: code.trim().length === 0 ? 0 : 1, kind: "code" });
        index += 1;
      }
      afterBlank = (lines[index - 1] ?? "").trim().length === 0;
      continue;
    }
    afterBlank = blank;
    if (tableRowPattern.test(line) && tableSeparatorPattern.test(lines[index + 1] ?? "")) {
      const head = [line, lines[index + 1] ?? ""];
      const rows: string[] = [];
      index += 2;
      while (index < lines.length && tableRowPattern.test(lines[index] ?? "")) {
        rows.push(lines[index] ?? "");
        index += 1;
      }
      units.push(...tableUnits(head, rows, limits));
      continue;
    }
    for (const piece of splitText(line, Math.max(1, Math.floor(limits.characters / 2)))) {
      // Each line counts as two blocks: a list item and its list, or a paragraph in a quote.
      units.push({
        rich: escapeRichLine(piece),
        markdown: piece,
        blocks: piece.trim().length === 0 ? 0 : 2,
        kind: "line",
      });
    }
    index += 1;
  }
  return units;
}

/** The opening of a fenced code block, which can stand after a list marker or a quote's `>`. */
interface Fence {
  /** The fence characters, such as "```". */
  readonly run: string;
  /** The text before each line inside the block: a quote keeps its `>`, a list marker becomes spaces. */
  readonly inner: string;
  /** The fence and its language, such as "```bash". */
  readonly info: string;
  /** True inside a quote: a line with no `>` ends the block. */
  readonly quoted: boolean;
}

function fenceOf(line: string): Fence | null {
  const container = containerPattern.exec(line);
  const quote = container?.[1] ?? "";
  const marker = container?.[2] ?? "";
  const rest = line.slice(quote.length + marker.length);
  const fence = openingFencePattern.exec(rest);
  if (fence === null) return null;
  const indent = fence[1] ?? "";
  return {
    run: fence[2] ?? "```",
    inner: quote + " ".repeat(marker.length) + indent,
    info: rest.slice(indent.length),
    quoted: quote.length > 0,
  };
}

/**
 * Adds the units of the code block that opens at `start`, and returns the index after it. Each
 * part of a long block opens and closes as the block does, so a fence in a list item or a quote
 * stays in its place. Code stays verbatim.
 */
function fenceUnits(lines: readonly string[], start: number, fence: Fence, limits: Limits, units: Unit[]): number {
  const body: string[] = [];
  let index = start + 1;
  let closing: string | null = null;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (fence.quoted && !/^\s*>/.test(line)) break;
    index += 1;
    if (closesFence(fence.quoted ? line.replace(quotePrefixPattern, "") : line, fence.run)) {
      closing = line;
      break;
    }
    body.push(line);
  }
  const close = closing ?? fence.inner + fence.run;
  const later = fence.inner + fence.info;
  const opening = lines[start] ?? "";
  const room = limits.characters - Math.max(opening.length, later.length) - close.length - 2;
  for (const [part, group] of groupLines(body, room, limits.characters).entries()) {
    const text = [part === 0 ? opening : later, ...group, close].join("\n");
    units.push({ rich: text, markdown: text, blocks: 1, kind: "code" });
  }
  return index;
}

/** A table in as few parts as the limits allow; each part repeats the header row. */
function tableUnits(head: readonly string[], rows: readonly string[], limits: Limits): Unit[] {
  const richHead = head.map((line) => escapeRichLine(line, true));
  const headLength = richHead.join("\n").length;
  const units: Unit[] = [];
  let group: string[] = [];
  let length = headLength;
  const flush = (): void => {
    const lines = [...head, ...group];
    units.push({
      rich: [...richHead, ...group.map((row) => escapeRichLine(row, true))].join("\n"),
      markdown: lines.join("\n"),
      blocks: 1 + 1 + group.length,
      kind: "table",
    });
    group = [];
    length = headLength;
  };
  for (const row of rows) {
    const rowLength = escapeRichLine(row, true).length + 1;
    if (group.length > 0 && (length + rowLength > limits.characters || group.length + 2 >= limits.blocks)) flush();
    length += rowLength;
    group.push(row);
  }
  flush();
  return units;
}

/** Packs code lines into groups that fit the room. A line too long for a group alone is cut. */
function groupLines(lines: readonly string[], room: number, characters: number): string[][] {
  const limit = Math.max(1, Math.min(room, characters));
  const groups: string[][] = [];
  let group: string[] = [];
  let length = 0;
  for (const line of lines) {
    for (const piece of splitText(line, limit)) {
      if (group.length > 0 && length + 1 + piece.length > limit) {
        groups.push(group);
        group = [];
      }
      length = group.length === 0 ? piece.length : length + 1 + piece.length;
      group.push(piece);
    }
  }
  if (group.length > 0 || groups.length === 0) groups.push(group);
  return groups;
}

/**
 * Escapes one line of Markdown outside code blocks, so that rich Markdown shows it as GitHub
 * Markdown would. Inline code stays verbatim. In a table row, `||` is an empty cell, not a spoiler.
 */
export function escapeRichLine(line: string, tableRow = false): string {
  let result = "";
  let index = 0;
  while (index < line.length) {
    const character = line.charAt(index);
    if (character === "`") {
      const run = /^`+/.exec(line.slice(index))?.[0] ?? "`";
      const close = closingRun(line, index + run.length, run.length);
      const end = close === -1 ? index + run.length : close + run.length;
      result += line.slice(index, end);
      index = end;
      continue;
    }
    if (character === "\\" && punctuationPattern.test(line.charAt(index + 1))) {
      // An escape that the model wrote already stays one escape.
      result += line.slice(index, index + 2);
      index += 2;
      continue;
    }
    const pair = line.slice(index, index + 2);
    if (pair === "==" || (pair === "||" && !tableRow)) {
      result += `\\${character}\\${character}`;
      index += 2;
      continue;
    }
    if (pair === "![") {
      // An image becomes a media block, which Telegram may refuse for a path it cannot reach: a link is safe.
      result += "\\![";
      index += 2;
      continue;
    }
    if (character === "$") result += "\\$";
    else if (character === "<" && !keptTag(line.slice(index))) result += "\\<";
    else if (character === "&" && !keptEntity(line.slice(index))) result += "\\&";
    else result += character;
    index += 1;
  }
  return result;
}

/** The index of the backtick run of exactly `size` that closes inline code, or -1. */
function closingRun(line: string, from: number, size: number): number {
  for (const match of line.slice(from).matchAll(/`+/g)) if (match[0].length === size) return from + match.index;
  return -1;
}

/**
 * True only for a tag of the exact shape that GitHub Markdown shows as format too. Any other `<`
 * stays text, so "a<b and c>d" never becomes bold.
 */
function keptTag(text: string): boolean {
  const tag = keptTagPattern.exec(text);
  if (tag === null) return false;
  if (tag[3] !== undefined) return true;
  const name = (tag[2] ?? "").toLowerCase();
  return keptTags.has(name) && (name !== "br" || tag[1] === "");
}

/** True for a `&` that starts no named entity, or one that Telegram takes. */
function keptEntity(text: string): boolean {
  const entity = /^&([a-z][a-z\d]*);/i.exec(text);
  return entity === null || keptEntities.has((entity[1] ?? "").toLowerCase());
}
