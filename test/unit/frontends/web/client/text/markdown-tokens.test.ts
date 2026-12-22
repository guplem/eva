import { describe, expect, test } from "bun:test";
import { maxColouredLength } from "../../../../../../src/frontends/web/client/text/code-view.ts";
import { markdownLines, type RawLine } from "../../../../../../src/frontends/web/client/text/markdown-tokens.ts";

/** The sample of the Sublime Text package MarkdownEditing, which the pretty raw view copies (#1393). */
const sample = [
  "# Sample Markdown",
  "",
  "This is some basic, sample markdown.",
  "",
  "## Text basics",
  "",
  "This is *italic*, **bold**, _italic_ and __bold__ text, but not snake_case_words.",
  "",
  "> __Here is some quotation__. Lorem ipsum dolor sit amet,",
  "> consectetur adipiscing elit, sed do eiusmod tempor",
  "> incididunt ut labore et dolore magna aliqua.",
  "",
  "## Links",
  "",
  'An [inline link](http://example.com), a [link with a title](http://example.com "Title") and a [reference link][ref].',
  "",
  "## Code",
  "",
  "Some `inline code` here.",
  "",
  "    <script>",
  "      alert(1);",
  "    </script>",
  "",
  "```java",
  "public class HelloWorld {",
  "    // Prints the text.",
  '    System.out.println("Hello, World");',
  "}",
  "```",
  "",
  "- one",
  "1. two",
  "---",
  "[ref]: http://example.com",
  '[other]: http://example.com/other "Other"',
  "[last]: <http://example.com/last>",
  "",
].join("\n");

const joined = (lines: readonly RawLine[]): string =>
  lines.map((line) => line.tokens.map((token) => token.text).join("")).join("");

/** Each token that is not plain text, with its flags, so a test reads like the source. */
function marked(lines: readonly RawLine[]): string[] {
  return lines.flatMap((line) =>
    line.tokens
      .filter(
        (token) => token.kind !== "plain" || token.strong === true || token.emphasis === true || token.strike === true,
      )
      .map((token) => {
        const flags = [token.strong ? "+strong" : "", token.emphasis ? "+emphasis" : "", token.strike ? "+strike" : ""];
        return `${token.kind}${flags.join("")}:${token.text}`;
      }),
  );
}

const lineOf = (text: string): RawLine => markdownLines(text)[0] ?? { kind: "plain", tokens: [] };

describe("markdownLines: the pretty raw view of Markdown (#1393)", () => {
  test("the tokens hold the whole text, in order, for any text", () => {
    const texts = [
      sample,
      sample.replaceAll("\n", "\r\n"),
      "",
      "no final newline",
      "\n\n\n",
      "```js\nlet a = 1;\nno closing fence",
      "---\ntitle: A\n---\n# Body",
      "---\nfront matter that never closes",
      "<!-- a comment\nover lines -->after",
      "**unclosed bold and `unclosed code and [unclosed link](http://x",
      "x".repeat(maxColouredLength + 1),
    ];
    for (const text of texts) expect(joined(markdownLines(text))).toBe(text);
  });

  test("each line keeps its own line ending, so a view draws one block per line", () => {
    const lines = markdownLines("a\r\nb\n\nc");
    expect(lines.map((line) => line.tokens.map((token) => token.text).join(""))).toEqual(["a\r\n", "b\n", "\n", "c"]);
  });

  test("an empty text has no lines", () => {
    expect(markdownLines("")).toEqual([]);
  });

  test("the sample gets the line kinds of MarkdownEditing", () => {
    const kinds = markdownLines(sample).map((line) => line.kind);
    expect(kinds.slice(0, 13)).toEqual([
      "heading",
      "plain",
      "plain",
      "plain",
      "heading",
      "plain",
      "plain",
      "plain",
      "quote",
      "quote",
      "quote",
      "plain",
      "heading",
    ]);
    expect(kinds.slice(24, 30)).toEqual(["fence", "code", "code", "code", "code", "fence"]);
    expect(kinds.slice(31)).toEqual(["plain", "plain", "rule", "reference", "reference", "reference"]);
  });

  test("a heading has its level, a dim marker and its own text", () => {
    const line = lineOf("## Text basics ##\n");
    expect(line.kind).toBe("heading");
    expect(line.level).toBe(2);
    expect(marked([line])).toEqual(["marker:## ", "marker: ##"]);
    expect(lineOf("#hashtag").kind).toBe("plain");
  });

  test("bold, italic and strike mark their text, and their markers are dim", () => {
    expect(marked([lineOf("a *i* **b** _j_ __c__ ~~s~~")])).toEqual([
      "marker:*",
      "plain+emphasis:i",
      "marker:*",
      "marker:**",
      "plain+strong:b",
      "marker:**",
      "marker:_",
      "plain+emphasis:j",
      "marker:_",
      "marker:__",
      "plain+strong:c",
      "marker:__",
      "marker:~~",
      "plain+strike:s",
      "marker:~~",
    ]);
  });

  test("emphasis nests, and a mark inside bold stays bold", () => {
    expect(marked([lineOf("**a _b_ `c`**")])).toEqual([
      "marker:**",
      "plain+strong:a ",
      "marker+strong:_",
      "plain+strong+emphasis:b",
      "marker+strong:_",
      "plain+strong: ",
      "code+strong:`c`",
      "marker:**",
    ]);
  });

  test("an underscore inside a word is no italic, as in the formatted view", () => {
    expect(marked([lineOf("snake_case_words and 2*3*4 and a * b *")])).toEqual([]);
  });

  test("a code span keeps its marks literal, and an unclosed tick is text", () => {
    expect(marked([lineOf("`**a**` and ``a ` b`` and `open")])).toEqual(["code:`**a**`", "code:``a ` b``"]);
  });

  test("a link has its text and a separate address, with its title, that a view can fold", () => {
    expect(marked([lineOf('[a](http://x.com "T") and ![img](pic.png) and [b][ref]')])).toEqual([
      "marker:[",
      "link-text:a",
      "marker:](",
      'link-address:http://x.com "T"',
      "marker:)",
      "marker:![",
      "link-text:img",
      "marker:](",
      "link-address:pic.png",
      "marker:)",
      "marker:[",
      "link-text:b",
      "marker:][",
      "link-label:ref",
      "marker:]",
    ]);
  });

  test("a bracket that starts no link stays text", () => {
    expect(marked([lineOf("- [ ] task and [note] and [x](")])).toEqual(["list-marker:- "]);
  });

  test("a bare address and an autolink show as addresses", () => {
    expect(marked([lineOf("See https://example.com/a. Or <https://example.com/b>.")])).toEqual([
      "url:https://example.com/a",
      "marker:<",
      "url:https://example.com/b",
      "marker:>",
    ]);
  });

  test("a reference definition is dim, with its address apart", () => {
    const line = lineOf('[ref]: http://example.com "Title"');
    expect(line.kind).toBe("reference");
    expect(marked([line])).toEqual(["marker:[", "link-label:ref", "marker:]:", "url:http://example.com"]);
  });

  test("list markers, rules and quote markers are dim", () => {
    expect(marked([lineOf("  - item")])).toEqual(["list-marker:- "]);
    expect(marked([lineOf("12. item")])).toEqual(["list-marker:12. "]);
    expect(lineOf("* * *").kind).toBe("rule");
    expect(marked([lineOf("***")])).toEqual(["marker:***"]);
    expect(marked([lineOf("> > deep *a*")])).toEqual(["marker:> > ", "marker:*", "plain+emphasis:a", "marker:*"]);
  });

  test("a fenced block colours its code by the language of its fence", () => {
    const lines = markdownLines('```java\npublic class A {\n  // note\n  String s = "x";\n}\n```\nafter');
    expect(lines.map((line) => line.kind)).toEqual(["fence", "code", "code", "code", "code", "fence", "plain"]);
    expect(marked(lines)).toEqual([
      "marker:```",
      "marker:java",
      "keyword:public",
      "keyword:class",
      "comment:// note",
      'string:"x"',
      "marker:```",
    ]);
  });

  test("a block comment over many lines is cut at each line", () => {
    const lines = markdownLines("```ts\n/* one\ntwo */\n```");
    expect(lines.map((line) => line.tokens.map((token) => `${token.kind}:${token.text}`))).toEqual([
      ["marker:```", "marker:ts", "plain:\n"],
      ["comment:/* one", "plain:\n"],
      ["comment:two */", "plain:\n"],
      ["marker:```"],
    ]);
  });

  test("an unclosed fence makes the rest of the text code", () => {
    const lines = markdownLines("```\n# not a heading\n**no bold**");
    expect(lines.map((line) => line.kind)).toEqual(["fence", "code", "code"]);
    expect(marked(lines)).toEqual(["marker:```"]);
  });

  test("a longer fence holds a shorter one, as in the formatted view", () => {
    const lines = markdownLines("````md\n```\n````\nafter");
    expect(lines.map((line) => line.kind)).toEqual(["fence", "code", "fence", "plain"]);
  });

  test("front matter at the top is coloured as config", () => {
    const lines = markdownLines("---\ntitle: A # note\ndraft: true\n---\n# Body");
    expect(lines.map((line) => line.kind)).toEqual([
      "front-matter",
      "front-matter",
      "front-matter",
      "front-matter",
      "heading",
    ]);
    expect(marked(lines.slice(0, 4))).toEqual(["marker:---", "comment:# note", "keyword:true", "marker:---"]);
    expect(markdownLines("text\n---\na: b\n---")[1]?.kind).toBe("rule");
  });

  test("an HTML comment can span lines, and a tag shows as a tag", () => {
    const lines = markdownLines('<!-- one\ntwo --> *a*\n<div class="x">');
    expect(marked(lines)).toEqual([
      "comment:<!-- one",
      "comment:two -->",
      "marker:*",
      "plain+emphasis:a",
      "marker:*",
      'tag:<div class="x">',
    ]);
  });

  test("a table row has dim pipes", () => {
    expect(marked([lineOf("| a | b |")])).toEqual(["marker:|", "marker:|", "marker:|"]);
  });

  test("a text past the coloured limit is one plain token, so the page stays fast", () => {
    const text = "# a\n".repeat(maxColouredLength);
    expect(markdownLines(text)).toEqual([{ kind: "plain", tokens: [{ kind: "plain", text }] }]);
  });

  test("a lone carriage return ends a line, as a text box shows it", () => {
    const text = "# Old\rA **mac** file\r\rlast\r\nend";
    const lines = markdownLines(text);
    expect(joined(lines)).toBe(text);
    expect(lines.map((line) => line.tokens.map((token) => token.text).join(""))).toEqual([
      "# Old\r",
      "A **mac** file\r",
      "\r",
      "last\r\n",
      "end",
    ]);
    expect(lines[0]?.kind).toBe("heading");
  });

  test("a wiki link has dim brackets and the name in the colour of a link", () => {
    expect(marked([lineOf("See [[Trip plan]] and [[Notes/Walks|the walks]].")])).toEqual([
      "marker:[[",
      "link-text:Trip plan",
      "marker:]]",
      "marker:[[",
      "link-text:Notes/Walks",
      "marker:|",
      "link-text:the walks",
      "marker:]]",
    ]);
    // As the backlinks read them: no bracket and no line break inside.
    expect(marked([lineOf("[[a [b]] and [[]] and [[open")])).toEqual([]);
  });

  test("italic around bold shows italic on its outer parts, as the formatted view does", () => {
    expect(marked([lineOf("*a **b** c*")])).toEqual([
      "marker:*",
      "plain+emphasis:a ",
      "marker+emphasis:**",
      "plain+strong+emphasis:b",
      "marker+emphasis:**",
      "plain+emphasis: c",
      "marker:*",
    ]);
    expect(marked([lineOf("_a __b__ c_")])).toEqual([
      "marker:_",
      "plain+emphasis:a ",
      "marker+emphasis:__",
      "plain+strong+emphasis:b",
      "marker+emphasis:__",
      "plain+emphasis: c",
      "marker:_",
    ]);
    // A pair that crosses a bold pair stays text, as in the formatted view.
    expect(marked([lineOf("*a **b* c**")])).toEqual(["marker:**", "plain+strong:b* c", "marker:**"]);
  });

  test("a fenced block inside a quote colours its code inside the quote", () => {
    const lines = markdownLines('> ```js\n> let a = "x";\n> ```\n> after');
    expect(lines.map((line) => [line.kind, line.quoted === true])).toEqual([
      ["fence", true],
      ["code", true],
      ["fence", true],
      ["quote", false],
    ]);
    expect(marked(lines.slice(0, 3))).toEqual([
      "marker:> ",
      "marker:```",
      "marker:js",
      "marker:> ",
      "keyword:let",
      'string:"x"',
      "marker:> ",
      "marker:```",
    ]);
    // A line that leaves the quote ends the block.
    const left = markdownLines("> ```\n> code\nplain *a*");
    expect(left.map((line) => line.kind)).toEqual(["fence", "code", "plain"]);
    expect(marked(left.slice(2))).toEqual(["marker:*", "plain+emphasis:a", "marker:*"]);
  });

  test("the time grows with the size of the text, not with its square", () => {
    const hostile = [
      "**a ".repeat(40_000),
      "[".repeat(150_000),
      "`a ``b ".repeat(25_000),
      "_a ".repeat(50_000),
      "<a ".repeat(50_000),
      "[a](b ".repeat(25_000),
      `#${" ".repeat(150_000)}x`,
      // A failed address scan must not start again at each character of its run, or at each bracket.
      "http:///".repeat(18_750),
      `${"[".repeat(75_000)}](${"x".repeat(75_000)}`,
      `${"![".repeat(37_500)}](${"x".repeat(75_000)}`,
      // The rest of the family, at 150,000 characters each.
      "*".repeat(150_000),
      "*a".repeat(75_000),
      "_".repeat(150_000),
      "_a".repeat(75_000),
      "`".repeat(150_000),
      "`a".repeat(75_000),
      "~~".repeat(75_000),
      "~~a".repeat(50_000),
      "<".repeat(150_000),
      "<a".repeat(75_000),
      "<!--".repeat(37_500),
      "[[".repeat(75_000),
      `${"[[".repeat(37_500)}${"a".repeat(37_500)}]]`,
      "[[a|".repeat(37_500),
      "* ".repeat(75_000),
      "> ".repeat(75_000),
      "> ```\n".repeat(25_000),
      "*a **b ".repeat(21_428),
      "](".repeat(75_000),
      `[a](${"(".repeat(150_000)}`,
    ];
    for (const text of hostile) {
      const start = performance.now();
      expect(joined(markdownLines(text))).toBe(text);
      expect(performance.now() - start).toBeLessThan(1_000);
    }
  });
});
