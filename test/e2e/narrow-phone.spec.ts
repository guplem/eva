import { expect, test, type Locator, type Page } from "@playwright/test";
import { settingsSections } from "../../src/frontends/web/client/settings/settings-routes.ts";
import { logIn } from "./support/login.ts";

/**
 * A narrow phone, 320 px wide, with long real names in the demo vault: no page scrolls sideways
 * (issue 675). The demo server writes the long names in `serve-demo.ts`.
 */

const narrowPhone = { width: 320, height: 640 };

// The test sets its own screen, so one browser run is enough.
test.beforeEach(() => {
  test.skip(test.info().project.name !== "phone");
});
test.use({ viewport: narrowPhone });

/** Opens a new chat and sends a message, once the chat shows. A message typed before that can go to no chat. */
async function sendInNewChat(page: Page, text: string): Promise<void> {
  const created = await page.request.post("/api/sessions", { data: { mode: "assistant" } });
  const { id } = (await created.json()) as { id: string };
  await page.goto(`/#/chat/${id}`);
  await expect(page.getByRole("region", { name: /^Branch/ })).toBeVisible();
  const composer = page.getByLabel("Message").first();
  await composer.fill(text);
  await composer.press("Control+Enter");
  await expect(page.locator(".msg.me").first()).toBeVisible();
}

/**
 * Each visible element that reaches past the right edge of the screen, or of a box that scrolls.
 * A box that scrolls hides this from the width of the page, so the test looks at each element,
 * and at each box that scrolls sideways.
 * A box that clips, such as a chip that gets shorter, cuts its content on purpose.
 * A code block, a diff, the branch map and the index row of a Settings page scroll sideways on purpose,
 * so wide content in them is fine.
 */
function pastTheEdge(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const sideways = "pre, .diff, .branch-map-column, .page-index-row";
    const found = new Set<string>();
    for (const element of document.querySelectorAll<HTMLElement>("body *")) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || getComputedStyle(element).visibility === "hidden") continue;
      if (element.closest(sideways) !== null) continue;
      const label = `${element.tagName.toLowerCase()}${[...element.classList].map((name) => `.${name}`).join("")}`;
      // Text with no break point spills out of its own box, which keeps its width, and the box around it scrolls.
      if (/auto|scroll/.test(getComputedStyle(element).overflowX) && element.scrollWidth > element.clientWidth + 1) {
        found.add(`${label} scrolls sideways`);
      }
      let edge = innerWidth;
      let clipped = false;
      for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
        const overflowX = getComputedStyle(parent).overflowX;
        if (overflowX === "visible") continue;
        const outer = parent.getBoundingClientRect();
        const right = outer.left + parent.clientLeft + parent.clientWidth;
        if (overflowX === "hidden" || overflowX === "clip") clipped ||= box.right > right + 1;
        else edge = Math.min(edge, right);
      }
      if (clipped || box.right <= edge + 1) continue;
      found.add(`${label}: ${String(Math.round(box.right - edge))} px`);
    }
    if (document.documentElement.scrollWidth > innerWidth + 1) found.add("the page scrolls sideways");
    return [...found];
  });
}

async function expectNoSideScroll(page: Page, address: string, shown: Locator): Promise<void> {
  await expect(shown, address).toBeVisible();
  expect(await pastTheEdge(page), address).toEqual([]);
}

test("no page scrolls sideways on a narrow phone, also with long names", async ({ page }) => {
  await logIn(page);
  const longProject = page.getByRole("button", { name: /Northwind Holdings reporting backend/ });
  const longNote = page.getByRole("link", { name: /Benachrichtigungseinstellungen/ });
  const pages: [string, Locator][] = [
    ["#/chats", page.locator(".composer-box")],
    ["#/home", page.locator(".home-buttons")],
    ["#/projects", longProject],
    ["#/files/Notes", longNote],
    ["#/eva-work", page.locator(".things-list")],
    ["#/notifications", page.getByRole("heading", { level: 1 })],
    ["#/settings", page.locator(".section-card").first()],
    ["#/cases", page.locator(".life-card").first()],
    ["#/people", page.getByRole("button", { name: /Wolfeschlegelsteinhausenbergerdorff/ })],
    ["#/inventory", page.locator(".life-card").first()],
    ["#/pets", page.locator(".life-card").first()],
    ["#/periods", page.locator(".life-card").first()],
    ["#/cases/2026-09-01-bumper-claim", page.locator(".life-steps")],
    ["#/people/Wolfeschlegelsteinhausenbergerdorff%20Example", page.locator(".life-facts")],
  ];
  for (const [address, shown] of pages) {
    await page.goto(`/${address}`);
    await expectNoSideScroll(page, address, shown);
  }

  await page.goto("/#/projects");
  await longProject.click();
  await expectNoSideScroll(
    page,
    "the long project",
    page.getByRole("heading", { level: 1, name: /Northwind Holdings reporting backend/ }),
  );

  // Each section of Settings. A wait for the title of the section, so the check never reads the page before.
  for (const section of settingsSections) {
    const address = `#/settings/${section.id}`;
    await page.goto(`/${address}`);
    await expect(page.getByRole("heading", { level: 1, name: section.title, exact: true })).toBeVisible();
    await expectNoSideScroll(page, address, page.locator(".settings-page .card").first());
  }
});

test("the bar of a note keeps the Formatted / Raw control and Edit on the screen of a narrow phone (#1393)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Notes/Formats/field-guide.md");
  const file = page.getByRole("region", { name: "File text" });
  const bar = file.locator(".files-file-bar");
  const views = file.getByRole("group", { name: "File view" });
  await expectNoSideScroll(page, "the formatted note", views);
  // The options keep their names for a screen reader, also when they show only an icon.
  await expect(views.getByRole("button", { name: "Formatted" })).toBeVisible();
  await views.getByRole("button", { name: "Raw" }).click();
  await expectNoSideScroll(page, "the raw note", file.locator("pre.raw-text"));
  // One row holds the whole bar, so the text starts high on the screen.
  const row = await bar.evaluate((element) => {
    const tops = [...element.querySelectorAll<HTMLElement>("button")]
      .filter((button) => button.offsetParent !== null)
      .map((button) => Math.round(button.getBoundingClientRect().top + button.getBoundingClientRect().height / 2));
    return Math.max(...tops) - Math.min(...tops);
  });
  expect(row).toBeLessThanOrEqual(2);
  await file.getByRole("button", { name: "Edit" }).click();
  await expectNoSideScroll(page, "the editor", file.getByRole("textbox", { name: /^Text of / }));
});

test("the three modes of a Thing fit one row of the bar on a narrow phone (#1570)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/files/Life/Things/Renew%20the%20passport.thing.md");
  const file = page.getByRole("region", { name: "File text" });
  const views = file.getByRole("group", { name: "File view" });
  const shown: [string, Locator][] = [
    ["Formatted", file.locator(".thing-facts")],
    ["Form", file.getByRole("form", { name: "Fields of the Thing" })],
    ["Raw", file.locator("pre.raw-text")],
  ];
  for (const [mode, content] of shown) {
    const button = views.getByRole("button", { name: mode, exact: true });
    if ((await button.getAttribute("aria-pressed")) !== "true") await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expectNoSideScroll(page, mode, content);
  }
  // The bar shows less at each width, so it keeps one row at all of them.
  const buttons = file.locator(".files-file-bar button");
  for (const width of [430, 400, 399, 375, 352, 351, 336, 320]) {
    await page.setViewportSize({ width, height: narrowPhone.height });
    await expect
      .poll(
        () =>
          buttons.evaluateAll((all) => {
            const middles = all
              .map((each) => each.getBoundingClientRect())
              .filter((box) => box.height > 0)
              .map((box) => Math.round(box.top + box.height / 2));
            return Math.max(...middles) - Math.min(...middles);
          }),
        { message: `${String(width)} px`, timeout: 3000 },
      )
      .toBeLessThanOrEqual(2);
  }
  await expect(file.getByRole("button", { name: "Edit" })).toBeVisible();
});

/** Adds an element far below the screen, as a stray part of a page would, and tries to scroll the document to it. */
async function scrollPastTheScreen(page: Page): Promise<{ scrolled: number; room: number }> {
  return page.evaluate(() => {
    const stray = document.createElement("div");
    stray.style.cssText = "position: absolute; top: 300vh; left: 0; width: 10px; height: 10px;";
    document.body.append(stray);
    scrollTo(0, 400);
    stray.scrollIntoView();
    const root = document.documentElement;
    const result = { scrolled: scrollY, room: root.scrollHeight - innerHeight };
    scrollTo(0, 0);
    stray.remove();
    return result;
  });
}

test("the app never scrolls as a whole, also when a part reaches below the screen (#1378)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/chats");
  await expect(page.locator(".composer-box")).toBeVisible();
  expect(await scrollPastTheScreen(page)).toEqual({ scrolled: 0, room: 0 });
  // The tab bar stays at the bottom of the screen.
  const nav = await page.getByRole("navigation", { name: "Main" }).boundingBox();
  expect(Math.round((nav?.y ?? 0) + (nav?.height ?? 0))).toBe(narrowPhone.height);
});

test("the login page still scrolls on a low screen (#1378)", async ({ page }) => {
  await page.setViewportSize({ width: narrowPhone.width, height: 300 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
  const scrolled = await page.evaluate(() => {
    scrollTo(0, 100);
    return scrollY;
  });
  expect(scrolled).toBe(100);
});

test("a chat and its details do not scroll sideways on a narrow phone", async ({ page }) => {
  await logIn(page);
  const created = await page.request.post("/api/sessions", { data: { mode: "assistant" } });
  const { id } = (await created.json()) as { id: string };
  await page.goto(`/#/chat/${id}`);
  // A long address has no break point. It also becomes the title of the chat.
  const words = "quarterly-reporting-backend-notifications@northwind-holdings.example.com";
  const composer = page.getByLabel("Message").first();
  await composer.fill(words);
  await composer.press("Control+Enter");
  await expectNoSideScroll(page, "the chat", page.locator(".message.answer").filter({ hasText: words }));

  await page.getByRole("heading", { level: 1 }).getByRole("button").click();
  await expectNoSideScroll(page, "the chat details", page.getByRole("dialog", { name: "This chat" }));
});

test.describe("with a touch screen", () => {
  test.use({ hasTouch: true });

  test("the raw text of a message fits its bubble on a narrow phone, and a tap shows it (#1393)", async ({ page }) => {
    await logIn(page);
    await sendInNewChat(
      page,
      "show me the tour of marks with https://example.com/an-address-with-no-break-point-at-all",
    );
    const answer = page.locator(".message.answer").filter({ hasText: "Trip plan" }).first();
    await answer.getByRole("button", { name: "Raw text" }).tap();
    const sent = page.locator(".msg.me").filter({ hasText: "tour of marks" }).first();
    await sent.getByRole("button", { name: "Raw text" }).tap();
    for (const bubble of [answer, sent.locator(".message.user")]) {
      const raw = bubble.locator("pre.raw-text");
      await expect(raw).toBeVisible();
      // A pre may scroll sideways on purpose. This one breaks each long line, so each line stays in the bubble.
      const past = await raw.evaluate((element) => {
        const edge = element.closest(".message")?.getBoundingClientRect().right ?? 0;
        const lines = [...element.querySelectorAll(".raw-line, .raw-line > *")];
        return lines.filter((line) => line.getBoundingClientRect().right > edge + 1).map((line) => line.textContent);
      });
      expect(past).toEqual([]);
    }
    expect(await pastTheEdge(page)).toEqual([]);
  });

  test("a tap shows a link address of the raw view and a second tap folds it; the chip is a large target (#1393)", async ({
    page,
  }) => {
    await logIn(page);
    await page.goto("/#/files/Notes/Formats/field-guide.md");
    const file = page.getByRole("region", { name: "File text" });
    await file.getByRole("group", { name: "File view" }).getByRole("button", { name: "Raw" }).tap();
    const raw = file.locator("pre.raw-text");
    const fold = raw.locator(".raw-fold").first();
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    // The chip takes a tap up to 20 px above and below its middle, and no tap further away.
    const box = await fold.boundingBox();
    const middle = { x: (box?.x ?? 0) + (box?.width ?? 0) / 2, y: (box?.y ?? 0) + (box?.height ?? 0) / 2 };
    const hits = await page.evaluate(
      ({ x, y }) =>
        [-21, -19, 19, 21].map((offset) => document.elementFromPoint(x, y + offset)?.closest(".raw-fold") !== null),
      middle,
    );
    expect(hits).toEqual([false, true, true, false]);
    // The target moves no text: the chip keeps the height of its line.
    const lineHeight = await raw.evaluate((element) => Number.parseFloat(getComputedStyle(element).lineHeight));
    expect(box?.height ?? 0).toBeLessThanOrEqual(lineHeight + 1);

    await fold.tap();
    const address = raw.locator(".raw-fold-open");
    await expect(address).toHaveText("https://example.com/weather/forecast-for-the-garden");
    await address.tap();
    await expect(address).toHaveCount(0);
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    await expect(fold).toHaveText("…");
  });

  test("the Raw text switches take a tap of 40 px, show no tooltip, and keep the row of actions (#1393)", async ({
    page,
  }) => {
    await logIn(page);
    await sendInNewChat(page, "show me the tour of marks");
    const toggle = page.locator(".answer-actions").getByRole("button", { name: "Raw text" }).first();
    await expect(toggle).toBeVisible();
    const actions = toggle.locator("xpath=..");
    // The bubble grows to its size first, and cuts its content while it grows.
    await expect
      .poll(() => toggle.evaluate((element) => element.closest(".message")?.getAnimations().length ?? 0))
      .toBe(0);
    // The actions keep one row: the target of the switch adds no width.
    const rows = await actions.evaluate((element) => {
      const middles = [...element.querySelectorAll("button")].map((button) => {
        const box = button.getBoundingClientRect();
        return Math.round(box.top + box.height / 2);
      });
      return new Set(middles).size;
    });
    expect(rows).toBe(1);
    // A square of 40 px from the lower left corner of the switch takes the tap. The button at its left keeps its own.
    // The message stays at the top of the chat (#1585), so the end of a long answer lies under the box. The person scrolls to it.
    await page.locator(".branches").evaluate((view) => {
      view.scrollTop = view.scrollHeight;
    });
    const square = (): Promise<{ corners: boolean[]; neighbour: boolean }> =>
      toggle.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const corners = [
          [box.left, box.bottom - 39.5],
          [box.left + 38.5, box.bottom - 39.5],
          [box.left, box.bottom - 0.5],
          [box.left + 38.5, box.bottom - 0.5],
        ];
        const before = element.previousElementSibling?.getBoundingClientRect();
        return {
          corners: corners.map(
            ([x, y]) => document.elementFromPoint(x ?? 0, y ?? 0)?.closest(".raw-toggle") === element,
          ),
          neighbour:
            before === undefined
              ? true
              : document.elementFromPoint(before.right - 1, before.top + before.height / 2)?.closest(".raw-toggle") ===
                null,
        };
      });
    await expect.poll(square).toEqual({ corners: [true, true, true, true], neighbour: true });
    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    // A tap shows no tooltip: it would cover the bubble on a phone.
    await page.waitForTimeout(600);
    await expect(page.getByRole("tooltip")).toHaveCount(0);

    const sent = page.locator(".msg.me").filter({ hasText: "tour of marks" }).first().getByRole("button", {
      name: "Raw text",
    });
    const own = await sent.boundingBox();
    expect(own?.width ?? 0).toBeGreaterThanOrEqual(40);
    expect(own?.height ?? 0).toBeGreaterThanOrEqual(40);
    await sent.tap();
    await expect(sent).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(600);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
  });
});
