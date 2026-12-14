/**
 * Turns the agent's Markdown into the HTML subset Telegram renders (lesson 58), ported from
 * Wall-I v1. HTML and not MarkdownV2: MarkdownV2 needs an escape before every `_`, `.`, `-`
 * and `!`, and one missed escape makes Telegram refuse the whole message. HTML reserves only
 * `<`, `>` and `&`. Telegram has no headings, lists or tables: a heading becomes a bold line,
 * a bullet a dot, and a table aligned columns in a monospace block.
 */
import { closesFence, openingFencePattern } from "../markdown-fence.ts";
import { escapeHtml, inlineHtml, unescapeHtml } from "../markdown-inline.ts";

// As in CommonMark, a closing run of # needs a space before it, so "C#" keeps its #.
const headingPattern = /^#{1,6}\s+(.*?)(?:\s*(?<=\s)#+)?\s*$/;
const bulletPattern = /^(\s*)[-*+]\s+(.*)$/;
const quotePattern = /^>\s?(.*)$/;
const rulePattern = /^\s*([-*_])(\s*\1){2,}\s*$/;
const tableRowPattern = /^\s*\|.*\|\s*$/;
const tableSeparatorPattern = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const ruleText = "──────";
/** A rule line can grow from 3 Markdown characters to `ruleText`, so a cut line leaves this room. */
const lineGrowth = ruleText.length - 3;

/**
 * Telegram refuses a message whose text passes 4096 characters after it parses the HTML. It
 * counts in UTF-16 units, as a JavaScript string does.
 */
export const telegramMessageLimit = 4_096;

/** One message of an answer: its HTML, and its Markdown for the plain text fallback (lesson 58). */
export interface TelegramPart {
  readonly html: string;
  readonly markdown: string;
}

/** A piece of HTML that stays whole, such as a line or a code block, with the text length that Telegram counts. */
interface Block {
  readonly html: string;
  readonly markdown: string;
  readonly length: number;
}

export function toTelegramHtml(markdown: string): string {
  return blocksOf(markdown, Number.POSITIVE_INFINITY)
    .map((block) => block.html)
    .join("\n");
}

/**
 * Converts Markdown into messages that each stay within `limit` after Telegram parses them. The
 * split comes after the conversion, because an aligned table can grow many times wider than its
 * Markdown. A code block, a table or a quote that passes the limit goes in parts, each closed
 * and opened again; each part of a table repeats its header. An answer with no visible text gives no part.
 */
export function toTelegramParts(markdown: string, limit = telegramMessageLimit): TelegramPart[] {
  const parts: TelegramPart[] = [];
  let current: Block[] = [];
  let length = 0;
  const flush = (): void => {
    const html = current.map((block) => block.html).join("\n");
    // Telegram refuses a message with no visible text: "message text is empty".
    if (!isBlank(unescapeHtml(withoutTags(html))))
      parts.push({ html, markdown: current.map((block) => block.markdown).join("\n") });
    current = [];
    length = 0;
  };
  for (const block of blocksOf(markdown, limit)) {
    const added = current.length === 0 ? block.length : length + 1 + block.length;
    if (added > limit) flush();
    length = current.length === 0 ? block.length : length + 1 + block.length;
    current.push(block);
  }
  flush();
  return parts;
}

/**
 * The text of Eva's own HTML, with no tags. The result only gives a length or a blank check, and it
 * never goes out as HTML. A loop, not a regex, so that no reader takes it for a sanitizer.
 */
function withoutTags(html: string): string {
  let text = "";
  let inTag = false;
  for (const char of html) {
    if (char === "<") inTag = true;
    else if (char === ">") inTag = false;
    else if (!inTag) text += char;
  }
  return text;
}

function isBlank(text: string): boolean {
  return text.trim().length === 0;
}

/** The length of the text that Telegram counts: the HTML without its tags, with each entity as one character. */
export function telegramTextLength(html: string): number {
  return unescapeHtml(withoutTags(html).replaceAll("&quot;", '"')).length;
}

/** Splits Markdown into chunks of at most `limit` characters, at line ends where possible. */
export function splitForTelegram(markdown: string, limit: number): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const line of markdown.split("\n")) {
    for (const piece of splitText(line, limit)) {
      const candidate = current.length === 0 ? piece : `${current}\n${piece}`;
      if (candidate.length <= limit) {
        current = candidate;
      } else {
        chunks.push(current);
        current = piece;
      }
    }
  }
  chunks.push(current);
  return chunks;
}

/**
 * Cuts text into pieces of at most `limit` UTF-16 units. A cut never falls between the two
 * halves of a surrogate pair, such as an emoji: a lone half is no valid UTF-8, and Telegram
 * refuses the whole message.
 */
export function splitText(text: string, limit: number): string[] {
  if (text.length <= limit) return [text];
  const pieces: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + limit, text.length);
    if (end < text.length && end - 1 > start && isHighSurrogate(text.charCodeAt(end - 1))) end -= 1;
    pieces.push(text.slice(start, end));
    start = end;
  }
  return pieces;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function blocksOf(markdown: string, limit: number): Block[] {
  const lines = markdown.split("\n");
  const blocks: Block[] = [];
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
      const language = fence[3] ?? "";
      for (const group of groupLines(body, limit, []))
        if (!isBlank(group.join("\n")))
          blocks.push({
            html: pre(group.join("\n"), language),
            markdown: [line.trim(), ...group, opening].join("\n"),
            length: group.join("\n").length,
          });
      continue;
    }
    if (tableRowPattern.test(line) && tableSeparatorPattern.test(lines[index + 1] ?? "")) {
      const rows = [line];
      index += 2;
      while (index < lines.length && tableRowPattern.test(lines[index] ?? "")) {
        rows.push(lines[index] ?? "");
        index += 1;
      }
      blocks.push(...tableBlocks(rows, limit));
      continue;
    }
    if (quotePattern.test(line)) {
      const quoted: string[] = [];
      let found = quotePattern.exec(lines[index] ?? "");
      while (index < lines.length && found) {
        quoted.push(...splitText(found[1] ?? "", limit));
        index += 1;
        found = quotePattern.exec(lines[index] ?? "");
      }
      blocks.push(...quoteBlocks(quoted, limit));
      continue;
    }
    // Inline Markdown only gets shorter as HTML text, so a cut of the Markdown bounds the HTML.
    for (const piece of splitText(line, Math.max(1, limit - lineGrowth))) {
      const html = blockLine(piece);
      blocks.push({ html, markdown: piece, length: telegramTextLength(html) });
    }
    index += 1;
  }
  return blocks;
}

/** The quoted lines in as few quotes as the limit allows. */
function quoteBlocks(quoted: readonly string[], limit: number): Block[] {
  const blocks: Block[] = [];
  let html: string[] = [];
  let markdown: string[] = [];
  let length = 0;
  const flush = (): void => {
    if (html.length === 0) return;
    blocks.push({ html: `<blockquote>${html.join("\n")}</blockquote>`, markdown: markdown.join("\n"), length });
    html = [];
    markdown = [];
    length = 0;
  };
  for (const source of quoted) {
    const line = inlineHtml(source);
    const lineLength = telegramTextLength(line);
    if (html.length > 0 && length + 1 + lineLength > limit) flush();
    length = html.length === 0 ? lineLength : length + 1 + lineLength;
    html.push(line);
    markdown.push(`> ${source}`);
  }
  flush();
  return blocks;
}

/** A table as aligned columns. A table too long for one message goes in parts that each repeat the header. */
function tableBlocks(rows: readonly string[], limit: number): Block[] {
  const [header = "", separator = "", ...body] = aligned(rows);
  const head = [header, separator];
  // A header that takes most of the room leaves too little for the rows, so the parts go without it.
  const repeated = head.join("\n").length + 1 <= limit / 2 ? head : [];
  const lines = repeated.length > 0 ? body : [...head, ...body];
  return groupLines(lines, limit, repeated).map((group) => {
    const text = [...repeated, ...group].join("\n");
    // The aligned columns read well as plain text too, and their length is known.
    return { html: pre(text, ""), markdown: text, length: text.length };
  });
}

/**
 * Packs lines into groups whose text, after the head lines, stays within the limit. A line too
 * long for a group alone is cut.
 */
function groupLines(lines: readonly string[], limit: number, head: readonly string[]): string[][] {
  const headLength = head.length === 0 ? 0 : head.join("\n").length + 1;
  const room = Math.max(1, limit - headLength);
  const groups: string[][] = [];
  let group: string[] = [];
  let length = 0;
  for (const line of lines) {
    for (const piece of splitText(line, room)) {
      if (group.length > 0 && length + 1 + piece.length > room) {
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

function blockLine(line: string): string {
  const heading = headingPattern.exec(line);
  if (heading) return `<b>${inlineHtml(heading[1] ?? "")}</b>`;
  if (rulePattern.test(line)) return ruleText;
  const bullet = bulletPattern.exec(line);
  if (bullet) return `${bullet[1] ?? ""}• ${inlineHtml(bullet[2] ?? "")}`;
  return inlineHtml(line);
}

function aligned(rows: readonly string[]): string[] {
  const cells = rows.map((row) =>
    row
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((cell) => cell.trim().replaceAll("**", "").replaceAll("`", "")),
  );
  const columnCount = Math.max(...cells.map((row) => row.length));
  const widths = Array.from({ length: columnCount }, (_, column) =>
    Math.max(...cells.map((row) => (row[column] ?? "").length)),
  );
  const header = cells[0] ?? [];
  const lines = [header, widths.map((width) => "-".repeat(width)), ...cells.slice(1)];
  return lines.map((row) =>
    row
      .map((cell, column) => cell.padEnd(widths[column] ?? 0))
      .join("  ")
      .trimEnd(),
  );
}

function pre(text: string, language: string): string {
  if (language.length > 0)
    return `<pre><code class="language-${escapeHtml(language)}">${escapeHtml(text)}</code></pre>`;
  return `<pre>${escapeHtml(text)}</pre>`;
}
