import { describe, expect, test } from "bun:test";
import {
  codeTokens,
  languageTokens,
  maxColouredLength,
  viewOf,
} from "../../../../../../src/frontends/web/client/text/code-view.ts";

describe("viewOf: how the Files page shows a file (issue 308)", () => {
  test("each format gets its own view, and an unknown one shows as plain text", () => {
    expect(viewOf("Methods/Plan.md")).toBe("markdown");
    expect(viewOf("README.MARKDOWN")).toBe("markdown");
    expect(viewOf("md")).toBe("plain");
    expect(viewOf("main.py")).toBe("code");
    expect(viewOf("config.yaml")).toBe("code");
    expect(viewOf("Media/logo.SVG")).toBe("image");
    expect(viewOf("Bank/Movements.csv")).toBe("table");
    expect(viewOf("list.TSV")).toBe("table");
    expect(viewOf("notes.txt")).toBe("plain");
    expect(viewOf("Makefile")).toBe("plain");
  });

  test("an HTML file shows as a page, and a JSON or XML file as a tree (#1381)", () => {
    expect(viewOf("page.html")).toBe("page");
    expect(viewOf("Reports/Year.HTM")).toBe("page");
    expect(viewOf("data/list.JSON")).toBe("tree");
    expect(viewOf("log.jsonl")).toBe("tree");
    expect(viewOf("feed.rss")).toBe("tree");
    // Comments are no JSON, so the tree reader would refuse each such file.
    expect(viewOf("settings.jsonc")).toBe("code");
  });
});

describe("codeTokens", () => {
  const kinds = (path: string, text: string): string[] =>
    codeTokens(path, text)
      .filter((token) => token.kind !== "plain")
      .map((token) => `${token.kind}:${token.text}`);

  test("the tokens hold the whole text, in order", () => {
    const text = 'const name = "Eva"; // the name\nreturn 42;\n';
    expect(
      codeTokens("main.ts", text)
        .map((token) => token.text)
        .join(""),
    ).toBe(text);
  });

  test("TypeScript marks keywords, strings, numbers and comments", () => {
    expect(kinds("main.ts", 'const name = "Eva"; // the name\nreturn 42; /* end */')).toEqual([
      "keyword:const",
      'string:"Eva"',
      "comment:// the name",
      "keyword:return",
      "number:42",
      "comment:/* end */",
    ]);
  });

  test("a word inside a string or a comment is not a keyword", () => {
    expect(kinds("main.py", "# if not\nprint('for you')")).toEqual(["comment:# if not", "string:'for you'"]);
  });

  test("Python keeps a triple-quoted string over many lines", () => {
    expect(kinds("main.py", 'def f():\n    """One\n    two"""')).toEqual(["keyword:def", 'string:"""One\n    two"""']);
  });

  test("HTML marks its tags, its attribute values and its comments", () => {
    expect(kinds("page.html", '<!-- top --><p class="x">if</p>')).toEqual([
      "comment:<!-- top -->",
      "tag:<p",
      'string:"x"',
      "tag:>",
      "tag:</p",
      "tag:>",
    ]);
  });

  test("JSON marks keys apart from string values", () => {
    expect(kinds("a.json", '{"on": true, "name": "Eva"}')).toEqual([
      'key:"on"',
      "keyword:true",
      'key:"name"',
      'string:"Eva"',
    ]);
  });

  test("a large file stays plain, so the page stays fast", () => {
    const text = "x".repeat(maxColouredLength + 1);
    expect(codeTokens("main.ts", text)).toEqual([{ kind: "plain", text }]);
  });

  test("a Rust lifetime and an apostrophe in HTML text start no string", () => {
    expect(kinds("main.rs", "fn f<'a>(x: &'a str) {}")).toEqual(["keyword:fn"]);
    expect(kinds("page.html", "<p>don't</p>")).toEqual(["tag:<p", "tag:>", "tag:</p", "tag:>"]);
  });

  test("an unclosed string ends at its line, so one quote does not colour the whole file", () => {
    expect(kinds("main.js", 'let a = "open\nlet b = 1')).toEqual([
      "keyword:let",
      'string:"open',
      "keyword:let",
      "number:1",
    ]);
  });

  test("a file of the JSON or XML family that does not parse still gets its colours (#1381)", () => {
    expect(codeTokens("log.jsonl", '{"a": 1')[1]).toEqual({ kind: "key", text: '"a"' });
    expect(codeTokens("map.geojson", '{"a": tru')[1]).toEqual({ kind: "key", text: '"a"' });
    expect(codeTokens("feed.rss", "<rss><channel>")[0]).toEqual({ kind: "tag", text: "<rss" });
    expect(codeTokens("walk.gpx", "<gpx")[0]).toEqual({ kind: "tag", text: "<gpx" });
  });
});

describe("languageTokens: the code of a fenced block (#1393)", () => {
  const kinds = (language: string, text: string): string[] =>
    languageTokens(language, text)
      .filter((token) => token.kind !== "plain")
      .map((token) => `${token.kind}:${token.text}`);

  test("the info word of a fence picks the grammar, by its extension or its common name", () => {
    expect(kinds("java", "public class A {}")).toEqual(["keyword:public", "keyword:class"]);
    expect(kinds("TypeScript", "const a = 1;")).toEqual(["keyword:const", "number:1"]);
    expect(kinds("python", "def f(): pass")).toEqual(["keyword:def", "keyword:pass"]);
    expect(kinds("bash", "# note")).toEqual(["comment:# note"]);
    expect(kinds("json", '{"a": true}')).toEqual(['key:"a"', "keyword:true"]);
    expect(kinds("html", "<p>")).toEqual(["tag:<p", "tag:>"]);
    expect(kinds("yaml", "on: yes")).toEqual(["keyword:on", "keyword:yes"]);
  });

  test("an unknown or empty language gives one plain token", () => {
    expect(languageTokens("", "if a")).toEqual([{ kind: "plain", text: "if a" }]);
    expect(languageTokens("brainfuck", "+-")).toEqual([{ kind: "plain", text: "+-" }]);
    expect(languageTokens("constructor", "if")).toEqual([{ kind: "plain", text: "if" }]);
  });
});
