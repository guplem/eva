import { describe, expect, test } from "bun:test";
import { noPill, phoneScrollbarQuery } from "../../../../src/frontends/web/client/ui/scroll-pill.ts";
import { linkedSheetNames, readSheet } from "../../../support/web-sheets.ts";

const styles = readSheet("ui-scrollbars.css");
const tokens = readSheet("ui-tokens.css");
const pillOwners = new Set(["ui-scrollbars.css", "files.css", "composer-row.css", "settings-phone.css"]);
const firefoxQuery = "@supports not selector(::-webkit-scrollbar) {";
const phoneQuery = `@media ${phoneScrollbarQuery} {`;

/** The text of the first block that starts with this prelude, up to its closing brace. */
function block(css: string, prelude: string): string {
  const start = css.indexOf(prelude);
  if (start === -1) return "";
  let depth = 0;
  for (let index = start; index < css.length; index += 1) {
    const char = css.charAt(index);
    if (char === "{") depth += 1;
    if (char === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(start, index + 1);
    }
  }
  return css.slice(start);
}

describe("the pearl scrollbar (issue 741)", () => {
  test("the thumb is a pill in the scrollbar tokens, with no arrow buttons", () => {
    expect(styles).toMatch(/::-webkit-scrollbar-button \{[^}]*display: none;/);
    expect(styles).toMatch(/::-webkit-scrollbar-track[^{]*\{[^}]*background: transparent;/);
    expect(styles).toMatch(/::-webkit-scrollbar-thumb \{[^}]*background-color: var\(--scrollbar-thumb\);/);
    expect(styles).toMatch(/::-webkit-scrollbar-thumb \{[^}]*border-radius: var\(--radius-pill\);/);
    expect(styles).toMatch(/::-webkit-scrollbar-thumb:hover \{[^}]*background-color: var\(--scrollbar-thumb-hover\);/);
    expect(styles).toMatch(/::-webkit-scrollbar-thumb:active \{[^}]*background-color: var\(--accent\);/);
  });

  test("only a mouse gets it, and a phone hides the browser's own bar (#1307)", () => {
    const outside = styles
      .replace(block(styles, "@media (hover: hover) and (pointer: fine) {\n  ::-webkit-scrollbar {"), "")
      .replace(block(styles, phoneQuery), "");
    expect(outside).not.toContain("::-webkit-scrollbar");
    expect(outside).not.toContain(firefoxQuery);
    // The other sheets draw no webkit scrollbar of their own, except the ones that hide one box (tested below).
    for (const file of linkedSheetNames().filter((name) => !pillOwners.has(name))) {
      expect(readSheet(file), file).not.toContain("::-webkit-scrollbar");
    }
    const phone = block(styles, phoneQuery);
    expect(phone).toContain("scrollbar-width: none;");
    expect(block(phone, "::-webkit-scrollbar {")).toContain("display: none;");
  });

  test("the phone pill skips each box that hides its bar on the desktop too (#1307)", () => {
    const hidden = block(block(styles, firefoxQuery), ".main-nav-scroll,");
    for (const box of noPill.split(", ")) expect(hidden).toContain(box);
  });

  test("each theme defines the scrollbar tokens", () => {
    const light = block(tokens, ":root {");
    const dark = block(block(tokens, "@media (prefers-color-scheme: dark) {"), ':root:not([data-theme="light"]) {');
    const picked = block(tokens, ':root[data-theme="dark"] {');
    for (const theme of [light, dark, picked]) {
      expect(theme).toContain("--scrollbar-thumb:");
      expect(theme).toContain("--scrollbar-thumb-hover:");
    }
  });

  test("Firefox gets the same colours", () => {
    const firefox = block(styles, firefoxQuery);
    expect(firefox).toContain("scrollbar-width: thin;");
    expect(firefox).toContain("scrollbar-color: var(--scrollbar-thumb) transparent;");
  });

  // Headless Chromium hides every scroll bar, so a browser test cannot see these bars.
  test("the favorites row and the folder path in Files show no scroll bar (#1165)", () => {
    const files = readSheet("files.css");
    const firefox = block(block(styles, firefoxQuery), ".main-nav-scroll,");
    for (const box of [".files-favorites ul", ".files-trail"]) {
      expect(block(files, `${box}::-webkit-scrollbar {`)).toContain("display: none;");
      expect(firefox).toContain(box);
    }
    expect(firefox).toContain("scrollbar-width: none;");
  });

  test("the row of suggested replies shows no scroll bar (#1172)", () => {
    const conversation = readSheet("composer-row.css");
    expect(block(conversation, ".composer-replies::-webkit-scrollbar {")).toContain("display: none;");
    expect(block(block(styles, firefoxQuery), ".main-nav-scroll,")).toContain(".composer-replies");
  });

  test("the index row of a Settings page shows no scroll bar", () => {
    expect(block(readSheet("settings-phone.css"), ".page-index-row::-webkit-scrollbar {")).toContain("display: none;");
    expect(block(block(styles, firefoxQuery), ".main-nav-scroll,")).toContain(".page-index-row");
  });

  test("no style sheet sets a standard scrollbar property outside the Firefox and phone queries", () => {
    // Chromium 121 and later ignore every ::-webkit-scrollbar rule on a box with one of these properties.
    // A phone hides every bar, so there no ::-webkit-scrollbar rule matters.
    for (const file of linkedSheetNames()) {
      const css = readSheet(file).replace(block(styles, firefoxQuery), "").replace(block(styles, phoneQuery), "");
      expect(css, file).not.toMatch(/scrollbar-(width|color)\s*:/);
    }
  });
});
