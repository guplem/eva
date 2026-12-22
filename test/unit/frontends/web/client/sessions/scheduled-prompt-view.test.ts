import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ScheduledPrompt } from "../../../../../../src/frontends/web/client/sessions/ScheduledPrompt.tsx";

// A render of the whole conversation would pull most of the web app into the coverage count.
function markupOf(prompt: string): string {
  return renderToStaticMarkup(createElement(ScheduledPrompt, { prompt, turnKey: "t0" }));
}

describe("ScheduledPrompt", () => {
  test("starts folded, with its name and the prompt", () => {
    const markup = markupOf("Check the mail.\n\nSay what is new.");
    expect(markup).toContain('class="message scheduled-prompt"');
    expect(markup).not.toContain("<details open");
    expect(markup).toContain("Prompt of Eva&#x27;s work");
    expect(markup).toContain('data-turn="t0"');
    expect(markup).toContain('<div class="scheduled-prompt-text">Check the mail.\n\nSay what is new.</div>');
  });

  test("a screen reader reads only its name while folded, and a chevron says it opens", () => {
    const markup = markupOf("Check the mail.");
    expect(markup).toContain('class="scheduled-prompt-preview" aria-hidden="true"');
    expect(markup).toContain("fold-chevron");
  });
});
