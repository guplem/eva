import { describe, expect, test } from "bun:test";
import { markdownLink } from "../../../../../../src/frontends/web/client/composer/pasted-link.ts";

describe("markdownLink (issue 1228)", () => {
  test("a link pasted over selected text makes a Markdown link", () => {
    expect(markdownLink("the docs", "https://example.com")).toBe("[the docs](https://example.com)");
    expect(markdownLink("a page", "http://example.com/a?b=1#c")).toBe("[a page](http://example.com/a?b=1#c)");
  });

  test("spaces around the pasted link do not count", () => {
    expect(markdownLink("the docs", "  https://example.com\n")).toBe("[the docs](https://example.com)");
  });

  test("spaces around the selection stay outside the link", () => {
    expect(markdownLink(" the docs ", "https://example.com")).toBe(" [the docs](https://example.com) ");
  });

  test("parentheses in the link are encoded, so the link does not end early", () => {
    expect(markdownLink("a page", "https://example.com/a_(b)")).toBe("[a page](https://example.com/a_%28b%29)");
  });

  test("a paste that is not one http or https link gives no link", () => {
    expect(markdownLink("the docs", "example.com")).toBeNull();
    expect(markdownLink("the docs", "ftp://example.com")).toBeNull();
    expect(markdownLink("the docs", "see https://example.com")).toBeNull();
    expect(markdownLink("the docs", "https://example.com https://example.org")).toBeNull();
    expect(markdownLink("the docs", "https://")).toBeNull();
    expect(markdownLink("the docs", "")).toBeNull();
  });

  test("no selection, or a selection of only spaces, gives no link", () => {
    expect(markdownLink("", "https://example.com")).toBeNull();
    expect(markdownLink("   ", "https://example.com")).toBeNull();
  });

  test("a selection that is already a link gives no link", () => {
    expect(markdownLink("https://example.org", "https://example.com")).toBeNull();
    expect(markdownLink(" HTTP://example.org ", "https://example.com")).toBeNull();
  });

  test("a selection with a line break or a square bracket gives no link", () => {
    expect(markdownLink("one\ntwo", "https://example.com")).toBeNull();
    expect(markdownLink("one\r\ntwo", "https://example.com")).toBeNull();
    expect(markdownLink("[the docs]", "https://example.com")).toBeNull();
    expect(markdownLink("the ] docs", "https://example.com")).toBeNull();
  });
});
