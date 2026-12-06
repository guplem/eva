import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TurnWordsView } from "../../../../../src/frontends/web/client/Conversation.tsx";
import { scheduledRunNote } from "../../../../../src/shared/scheduled-prompt.ts";

function markupOf(userText: string): string {
  return renderToStaticMarkup(createElement(TurnWordsView, { turn: { userText }, turnKey: "t0" }));
}

describe("TurnWordsView", () => {
  test("folds the prompt of a scheduled run, without Eva's note", () => {
    const markup = markupOf(`Check the mail.\n\nSay what is new.\n\n${scheduledRunNote}`);
    expect(markup).toContain('class="message scheduled-prompt"');
    expect(markup).not.toContain("<details open");
    expect(markup).toContain("Scheduled prompt");
    expect(markup).toContain('data-turn="t0"');
    expect(markup).toContain("Check the mail.");
    expect(markup).not.toContain("[[quiet]]");
    expect(markup).not.toContain("You</div>");
  });

  test("shows a message of the person as a bubble", () => {
    const markup = markupOf("Check the mail.");
    expect(markup).toContain('class="message user');
    expect(markup).not.toContain("scheduled-prompt");
  });
});
