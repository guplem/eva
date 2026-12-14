/**
 * Turns an answer's Markdown into Telegram rich messages (Bot API `sendRichMessage`). Rich
 * Markdown follows GitHub Markdown, so headings, lists, task lists and tables show as they are.
 * It also reads some syntax that GitHub Markdown has not: `$x$` math, `==marked==`, `||spoiler||`
 * and Telegram's own HTML tags. An escape keeps that text plain, as the person sees it on the web.
 * A code block and inline code stay verbatim.
 */
import { closesFence, openingFencePattern } from "../markdown-fence.ts";
import { cutText } from "./telegram-format.ts";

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
}

interface Limits {
  readonly characters: number;
  readonly blocks: number;
}

const tableRowPattern = /^\s*\|.*\|\s*$/;
const tableSeparatorPattern = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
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
  while (index < lines.length) {
    const line = lines[index] ?? "";
    const fence = openingFencePattern.exec(line);
    if (fence) {
      const opening = fence[2] ?? "```";
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !closesFence(lines[index] ?? "", opening)) {
        body.push(lines[index] ?? "");
        index += 1;
      }
      index += 1;
      const room = limits.characters - line.length - opening.length - 2;
      for (const group of groupLines(body, room, limits.characters)) {
        const text = [line, ...group, opening].join("\n");
        units.push({ rich: text, markdown: text, blocks: 1 });
      }
      continue;
    }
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
    for (const piece of cutText(line, Math.max(1, Math.floor(limits.characters / 2)))) {
      // Each line counts as two blocks: a list item and its list, or a paragraph in a quote.
      units.push({ rich: escapeRichLine(piece), markdown: piece, blocks: piece.trim().length === 0 ? 0 : 2 });
    }
    index += 1;
  }
  return units;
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
    for (const piece of cutText(line, limit)) {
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

/** True for a tag that GitHub Markdown shows too, and for a `<` that starts no tag, such as `a < b`. */
function keptTag(text: string): boolean {
  const tag = /^<\/?([a-z][\w-]*)/i.exec(text);
  if (tag === null) return !/^<[!?/]/.test(text);
  return keptTags.has((tag[1] ?? "").toLowerCase());
}

/** True for a `&` that starts no named entity, or one that Telegram takes. */
function keptEntity(text: string): boolean {
  const entity = /^&([a-z][a-z\d]*);/i.exec(text);
  return entity === null || keptEntities.has((entity[1] ?? "").toLowerCase());
}
