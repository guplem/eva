import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const web = join(import.meta.dir, "../../../../../../src/frontends/web");
const styles = readFileSync(join(web, "styles.css"), "utf8");
const conversation = readFileSync(join(web, "conversation.css"), "utf8");

function rules(css: string, selector: string): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...css.matchAll(new RegExp(`^\\s*${escaped} \\{[^}]*\\}`, "gm"))].map((match) => match[0]);
}

/** The text of the phone media query, up to the next rule at the top level. */
function phoneRules(css: string): string {
  const start = css.indexOf("@media (max-width: 760px) {");
  const end = css.indexOf("\n}\n", start);
  return css.slice(start, end);
}

describe("the space inside a chat bubble (issue 477)", () => {
  test("both bubbles take their space from the bubble tokens", () => {
    const padding = "padding: var(--bubble-padding-block) var(--bubble-padding-inline);";
    expect(rules(conversation, ".message.answer")[0]).toContain(padding);
    expect(rules(conversation, ".message.user")[0]).toContain(padding);
  });

  test("the bubble space comes from the space scale, on every side", () => {
    const root = rules(styles, ":root").join("\n");
    expect(root).toContain("--bubble-padding-block: var(--space-2);");
    expect(root).toContain("--bubble-padding-inline: var(--space-4);");
  });

  test("the page has one density, the compact one (#1316)", () => {
    expect(styles + conversation).not.toContain("data-density");
    const root = rules(styles, ":root").join("\n");
    expect(root).toContain("font-size: 13px;");
    expect(root).toContain("--space-3: 8px;");
    expect(root).toContain("--touch-target: 36px;");
  });

  test("the first icon of the action row lines up with the answer text", () => {
    expect(rules(conversation, "button.ghost")[0]).toContain("padding: 5px 12px;");
    expect(rules(conversation, ".answer-actions")[0]).toContain("margin-left: -12px;");
  });

  test("the background tasks of an answer sit at the right end of the row, apart from its actions (#864)", () => {
    expect(rules(conversation, ".answer-actions .answer-tasks")[0]).toContain("margin-left: auto;");
  });

  test("on a phone, the tall action buttons fill the bottom padding but stay inside the bubble", () => {
    expect(rules(phoneRules(conversation), ".answer-actions")[0]).toContain(
      "margin-bottom: calc(-1 * var(--bubble-padding-block));",
    );
  });
});
