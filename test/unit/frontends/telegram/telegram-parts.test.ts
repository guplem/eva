/** Splits an answer by the length that Telegram counts: the text after it parses the HTML. */
import { describe, expect, test } from "bun:test";
import {
  splitText,
  splitForTelegram,
  telegramTextLength,
  toTelegramHtml,
  toTelegramParts,
} from "../../../../src/frontends/telegram/telegram-format.ts";
import { parseTelegramHtml } from "../../../support/fake-telegram.ts";

const lonePattern = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe("telegramTextLength", () => {
  test("counts the text without tags, with each entity as one character", () => {
    expect(telegramTextLength('<b>a</b> &lt;<a href="https://example.com">x</a>')).toBe(4);
    expect(telegramTextLength("😀")).toBe(2);
  });
});

describe("toTelegramParts", () => {
  test("a short answer is one part, the same as toTelegramHtml", () => {
    const markdown = "## Title\nsome **bold** text\n```ts\nconst a = 1;\n```";
    expect(toTelegramParts(markdown)).toEqual([{ html: toTelegramHtml(markdown), markdown }]);
  });

  test("a wide table splits by its aligned width, and each part repeats the header", () => {
    const rows = Array.from(
      { length: 300 },
      (_, index) => `| row ${String(index)} | ${index === 0 ? "x".repeat(80) : "y"} | z |`,
    );
    const parts = toTelegramParts(["| a | b | c |", "|---|---|---|", ...rows].join("\n"));
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(telegramTextLength(part.html)).toBeLessThanOrEqual(4096);
      expect(part.html).toStartWith("<pre>a ");
      expect(part.html).toEndWith("</pre>");
    }
    expect(parts.map((part) => part.html).join("")).toContain("row 299");
  });

  test("a long code block is closed and opened again in each part, with its language", () => {
    const code = Array.from({ length: 200 }, (_, index) => `line ${String(index)} ${"c".repeat(40)}`).join("\n");
    const parts = toTelegramParts(`before\n\`\`\`ts\n${code}\n\`\`\`\nafter`);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(telegramTextLength(part.html)).toBeLessThanOrEqual(4096);
    const blocks = parts.flatMap(
      (part) => part.html.match(/<pre><code class="language-ts">[^<]*<\/code><\/pre>/g) ?? [],
    );
    expect(blocks.length).toBe(parts.length);
    expect(parts.at(-1)?.html).toEndWith("\nafter");
  });

  test("a long quote stays a quote in each part", () => {
    const quote = Array.from({ length: 100 }, () => `> ${"q".repeat(80)}`).join("\n");
    const parts = toTelegramParts(quote);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(part.html).toMatch(/^<blockquote>[^<]*<\/blockquote>$/);
      expect(telegramTextLength(part.html)).toBeLessThanOrEqual(4096);
    }
  });

  test("a line longer than the limit is cut, never inside an emoji", () => {
    const parts = toTelegramParts(`a${"😀".repeat(3000)}`, 4096);
    expect(parts.length).toBe(2);
    for (const part of parts) {
      expect(lonePattern.test(part.html)).toBe(false);
      expect(telegramTextLength(part.html)).toBeLessThanOrEqual(4096);
    }
  });

  test("a table with a header wider than the limit still fits each part", () => {
    const parts = toTelegramParts(`| ${"h".repeat(5000)} | b |\n|---|---|\n| 1 | 2 |`, 1000);
    for (const part of parts) expect(telegramTextLength(part.html)).toBeLessThanOrEqual(1000);
  });

  test("each part keeps its Markdown for the plain text fallback", () => {
    const parts = toTelegramParts(Array.from({ length: 3 }, () => "w".repeat(60)).join("\n"), 130);
    expect(parts.map((part) => part.markdown)).toEqual([`${"w".repeat(60)}\n${"w".repeat(60)}`, "w".repeat(60)]);
  });
});

describe("splitText", () => {
  test("never cuts between the two halves of an emoji", () => {
    const pieces = splitText(`a${"😀".repeat(10)}`, 4);
    expect(pieces.join("")).toBe(`a${"😀".repeat(10)}`);
    for (const piece of pieces) {
      expect(piece.length).toBeLessThanOrEqual(4);
      expect(lonePattern.test(piece)).toBe(false);
    }
  });
});

describe("splitForTelegram", () => {
  test("a split never leaves half of an emoji at the end of a part", () => {
    const parts = splitForTelegram(`a${"😀".repeat(2_000)}`, 3_500);
    for (const part of parts) expect(lonePattern.test(part)).toBe(false);
  });
});

describe("nesting", () => {
  test("emphasis that overlaps stays literal, so the HTML always nests", () => {
    expect(toTelegramHtml("**_a**_")).toBe("<b>_a</b>_");
    expect(toTelegramHtml("_a **b_ c**")).toBe("_a <b>b_ c</b>");
    expect(toTelegramHtml("_a **b** c_")).toBe("<i>a <b>b</b> c</i>");
  });

  test("Telegram takes the HTML of any mix of Markdown marks", () => {
    const marks = ["**", "*", "_", "~~", "`", "a", " ", "[x](https://e.com)", "<", "&"];
    let seed = 7;
    const next = (): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed;
    };
    for (let round = 0; round < 2_000; round += 1) {
      const line = Array.from({ length: 8 }, () => marks[next() % marks.length] ?? "").join("");
      const parsed = parseTelegramHtml(toTelegramHtml(line));
      if (!parsed.ok) throw new Error(`${line} gave ${toTelegramHtml(line)}: ${parsed.reason}`);
    }
  });
});
