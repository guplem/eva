import { describe, expect, test } from "bun:test";
import {
  layerProperties,
  rawLineClass,
  rawTokenClass,
  scrollbarRoom,
} from "../../../../../../src/frontends/web/client/text/raw-view.ts";

describe("the classes of the pretty raw view (#1393)", () => {
  test("plain text gets no class, so a view draws a bare text node", () => {
    expect(rawTokenClass({ kind: "plain", text: "a" })).toBeUndefined();
  });

  test("each kind gets its class, and code keeps the colours of the Files page", () => {
    expect(rawTokenClass({ kind: "marker", text: "**" })).toBe("raw-marker");
    expect(rawTokenClass({ kind: "code", text: "`a`" })).toBe("raw-code-span");
    expect(rawTokenClass({ kind: "link-address", text: "x" })).toBe("raw-link-address");
    expect(rawTokenClass({ kind: "keyword", text: "if" })).toBe("code-keyword");
  });

  test("emphasis adds its own classes to the kind", () => {
    expect(rawTokenClass({ kind: "plain", text: "a", strong: true, emphasis: true })).toBe("raw-strong raw-emphasis");
    expect(rawTokenClass({ kind: "code", text: "`a`", strike: true })).toBe("raw-code-span raw-strike");
  });

  test("a line gets the class of its kind", () => {
    expect(rawLineClass({ kind: "plain", tokens: [] })).toBe("raw-line");
    expect(rawLineClass({ kind: "front-matter", tokens: [] })).toBe("raw-line raw-front-matter");
    // A fenced block inside a quote keeps the bar of the quote.
    expect(rawLineClass({ kind: "code", tokens: [], quoted: true })).toBe("raw-line raw-code raw-in-quote");
  });
});

describe("the layer under the text of the editor (#1393)", () => {
  test("the layer copies every property that moves a glyph", () => {
    for (const name of ["font-family", "font-weight", "line-height", "letter-spacing", "white-space", "padding-left"]) {
      expect(layerProperties).toContain(name);
    }
  });

  test("the layer takes no colour from the textarea, so a switch of theme with no render still shows its text", () => {
    expect(layerProperties).not.toContain("color");
  });

  test("a scrollbar takes room inside the border, so the layer adds it to its padding", () => {
    const borders = { left: 1, right: 1, top: 1, bottom: 1 };
    expect(scrollbarRoom({ offsetWidth: 302, clientWidth: 285, offsetHeight: 100, clientHeight: 98 }, borders)).toEqual(
      {
        right: 15,
        bottom: 0,
      },
    );
    // A scaled page can round the client size up past the border box: the room is never below zero.
    expect(scrollbarRoom({ offsetWidth: 300, clientWidth: 300, offsetHeight: 90, clientHeight: 75 }, borders)).toEqual({
      right: 0,
      bottom: 13,
    });
  });
});
