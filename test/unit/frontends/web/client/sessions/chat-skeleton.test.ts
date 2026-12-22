import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatPanelLoading, ChatSkeleton } from "../../../../../../src/frontends/web/client/sessions/ChatSkeleton.tsx";

describe("the skeletons of an open chat", () => {
  test("the turns say that the chat loads, and end with the message box", () => {
    const markup = renderToStaticMarkup(createElement(ChatSkeleton));
    expect(markup).toContain("Loading the chat…");
    expect(markup).toMatch(/message user.*message answer.*composer-box/);
  });

  test("the details say nothing, because the chat beside them already does", () => {
    const markup = renderToStaticMarkup(createElement(ChatPanelLoading));
    expect(markup).toContain("chat-panel-frame");
    expect(markup).not.toContain('role="status"');
  });
});
