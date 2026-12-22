import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppSkeleton } from "../../../../../../src/frontends/web/client/app/AppSkeleton.tsx";

describe("AppSkeleton", () => {
  test("the first load copies the page that opens", () => {
    const pages = {
      chats: "composer-box",
      projects: "list-title-row",
      files: "files-search",
      "eva-work": "<h1>Eva&#x27;s work</h1>",
      things: "<h1>Things</h1>",
      settings: "settings-nav",
      notifications: "cards-skeleton",
    } as const;
    for (const [page, part] of Object.entries(pages)) {
      const markup = renderToStaticMarkup(createElement(AppSkeleton, { page: page as keyof typeof pages }));
      expect(markup).toContain("Loading Eva…");
      expect(markup).toContain(part);
    }
  });

  test("the home page loads as its own page: the widgets and the message box, with no chat list (#1037)", () => {
    const markup = renderToStaticMarkup(createElement(AppSkeleton, { page: "home" }));
    expect(markup).toContain("home-skeleton");
    expect(markup).toContain("composer-box");
    expect(markup).not.toContain("chat-list");
    // The visor is the current button of the home page, as in the real navigation.
    expect(markup).toMatch(/class="main-nav-visor"[^>]*aria-current="page"/);
    // A phone's header also holds the ☰ menu and the gear, so the page does not shift when it loads.
    const phone = renderToStaticMarkup(createElement(AppSkeleton, { page: "home", isPhone: true }));
    expect(phone.match(/class="icon-button"/g)?.length).toBe(3);
    expect(markup.match(/class="icon-button"/g)?.length).toBe(1);
  });

  test("Eva's visor is in the row of her answer, so the chat CSS puts it at the bottom", () => {
    const markup = renderToStaticMarkup(createElement(AppSkeleton, { page: "chats" }));
    expect(markup).toMatch(
      /<div class="msg"><span class="mk s skeleton-visor"[^>]*><\/span><div class="message answer"/,
    );
  });

  test("the navigation shows the list of the form: every entry on a computer, a short one on a phone", () => {
    const computer = renderToStaticMarkup(createElement(AppSkeleton, { page: "chats" }));
    const phone = renderToStaticMarkup(createElement(AppSkeleton, { page: "chats", isPhone: true }));
    expect(computer).toContain("nav-button nav-pets");
    expect(computer).toMatch(/<\/div><button class="nav-button nav-settings"/);
    expect(phone).toMatch(/nav-chats.*nav-files.*nav-projects.*nav-cases/);
    expect(phone).not.toContain("nav-button nav-eva-work");
    expect(phone).not.toContain("nav-button nav-settings");
  });

  test("the chat details show only when the person keeps them shown", () => {
    const shown = renderToStaticMarkup(createElement(AppSkeleton, { page: "chats", chatPanel: true }));
    const hidden = renderToStaticMarkup(createElement(AppSkeleton, { page: "chats" }));
    expect(shown).toContain("chat-panel-frame");
    expect(hidden).not.toContain("chat-panel-frame");
  });

  test("an open project shows its page, and a project chat shows a chat", () => {
    const list = renderToStaticMarkup(createElement(AppSkeleton, { page: "projects" }));
    const project = renderToStaticMarkup(createElement(AppSkeleton, { page: "projects", project: "page" }));
    const chat = renderToStaticMarkup(createElement(AppSkeleton, { page: "projects", project: "chat" }));
    expect(list).toContain("layout list-home");
    expect(project).not.toContain("list-home");
    expect(project).toContain("cards-skeleton");
    expect(chat).toContain("composer-box");
  });

  test("a Life page shows the shape of its list, or the facts of an entity", () => {
    for (const kind of ["cases", "people", "inventory", "pets", "periods"] as const) {
      const list = renderToStaticMarkup(createElement(AppSkeleton, { page: kind }));
      expect(list).toContain("life-skeleton");
      expect(list).toContain("life-card");
      const entity = renderToStaticMarkup(createElement(AppSkeleton, { page: kind, lifeEntity: true }));
      expect(entity).toContain("life-facts");
      expect(entity).not.toContain("life-skeleton");
    }
    // Only people and pets have a mark.
    expect(renderToStaticMarkup(createElement(AppSkeleton, { page: "people" }))).toContain("life-mark");
    expect(renderToStaticMarkup(createElement(AppSkeleton, { page: "periods" }))).toContain("life-grid rows");
  });

  test("a skeleton takes no focus", () => {
    expect(renderToStaticMarkup(createElement(AppSkeleton, { page: "settings" }))).toContain(
      'aria-hidden="true" inert=""',
    );
  });
});
