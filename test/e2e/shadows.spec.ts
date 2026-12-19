import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * A box that scrolls cuts everything outside its padding, also the shadow of a card in it.
 * The cut shows as a hard line in the soft shadow (issue 625).
 */

async function logIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByLabel(/Token/).fill("e2e-demo-token");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
}

/** Each card whose shadow a scrolling parent cuts, with the cut sides, such as `ul.files-list: top`. */
function cutShadows(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    // Past seven tenths of its blur, a shadow is too faint to see, so a cut there does not show.
    const visibleShare = 0.7;
    const sides = ["top", "right", "bottom", "left"] as const;
    type Sides = Record<(typeof sides)[number], number>;

    function reach(boxShadow: string): Sides {
      const most: Sides = { top: 0, right: 0, bottom: 0, left: 0 };
      for (const layer of boxShadow.split(/,(?![^(]*\))/)) {
        if (layer.includes("inset")) continue;
        const lengths = (layer.replace(/[a-z]+\([^)]*\)/g, "").match(/-?[\d.]+px/g) ?? []).map(parseFloat);
        const [x = 0, y = 0, blur = 0, spread = 0] = lengths;
        const size = blur * visibleShare + spread;
        most.top = Math.max(most.top, size - y);
        most.bottom = Math.max(most.bottom, size + y);
        most.left = Math.max(most.left, size - x);
        most.right = Math.max(most.right, size + x);
      }
      return most;
    }

    function label(element: Element): string {
      const classes = [...element.classList].join(".");
      return element.tagName.toLowerCase() + (classes === "" ? "" : `.${classes}`);
    }

    const found = new Set<string>();
    for (const card of document.querySelectorAll<HTMLElement>("*")) {
      const style = getComputedStyle(card);
      if (style.boxShadow === "none") continue;
      const box = card.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const needs = reach(style.boxShadow);
      for (let parent = card.parentElement; parent !== null; parent = parent.parentElement) {
        const parentStyle = getComputedStyle(parent);
        // A sticky bar, such as the message box, rests on the edge of its box on purpose.
        if (parentStyle.position === "sticky") break;
        if (parentStyle.overflowX === "visible" && parentStyle.overflowY === "visible") continue;
        const outer = parent.getBoundingClientRect();
        const left = outer.left + parseFloat(parentStyle.borderLeftWidth);
        const top = outer.top + parseFloat(parentStyle.borderTopWidth);
        const clip = { top, left, right: left + parent.clientWidth, bottom: top + parent.clientHeight };
        // A card that is partly scrolled away shows a cut on purpose.
        const inside =
          box.top >= clip.top - 1 &&
          box.left >= clip.left - 1 &&
          box.right <= clip.right + 1 &&
          box.bottom <= clip.bottom + 1;
        if (!inside) break;
        const room: Sides = {
          top: box.top - clip.top,
          right: clip.right - box.right,
          bottom: clip.bottom - box.bottom,
          left: box.left - clip.left,
        };
        // The edge of the screen hides a cut. Mid-scroll, more cards wait past the edge, so a cut there is a scroll.
        const hidden: Sides = {
          top: clip.top <= 1 || parent.scrollTop > 1 ? 1 : 0,
          right:
            clip.right >= innerWidth - 1 || parent.scrollLeft + parent.clientWidth < parent.scrollWidth - 1 ? 1 : 0,
          bottom:
            clip.bottom >= innerHeight - 1 || parent.scrollTop + parent.clientHeight < parent.scrollHeight - 1 ? 1 : 0,
          left: clip.left <= 1 || parent.scrollLeft > 1 ? 1 : 0,
        };
        const cut = sides.filter((side) => hidden[side] === 0 && needs[side] > room[side] + 1);
        if (cut.length > 0) found.add(`${label(card)}: ${cut.join(" ")}`);
        break;
      }
    }
    return [...found];
  });
}

test("No box that scrolls cuts the shadow of a card in it (issue 625)", async ({ page }, testInfo) => {
  await page.route("**/api/files/favorites", (route) =>
    route.fulfill({
      json: [
        { path: "Notes", name: "Notes", kind: "folder" },
        { path: "AGENTS.md", name: "AGENTS.md", kind: "file" },
      ],
    }),
  );
  await logIn(page);
  // A chat of its own, so #/chats shows a chat with its details, whatever ran before this test.
  await page.goto("/#/chats/new");
  const composer = page.getByLabel("Message").first();
  await composer.fill("shade of a quiet room");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toBeVisible();
  const file = `Notes/${testInfo.project.name}-list.md`;
  // Only the hash changes, so the page does not load again: wait for the cards of each page.
  const pages: [string, Locator[]][] = [
    ["#/chats", [page.locator(".composer-box")]],
    // The message suggestions of the New chat page (#1231).
    ["#/chats/new", [page.getByRole("group", { name: "Suggestions" }).getByRole("button").first()]],
    // The home page with the widget grid (#691) and the Things session (#1413).
    [
      "#/home",
      [page.locator(".widget-grid .widget-card").first(), page.getByRole("region", { name: "Things session" })],
    ],
    ["#/files/Notes", [page.getByRole("list", { name: "Contents of Notes" })]],
    [`#/files/${file}`, [page.getByRole("region", { name: "File text" })]],
    ["#/projects", [page.locator("button.project-card").first()]],
    ["#/projects/stats", [page.getByRole("region", { name: "By month" })]],
    // An open project: its card in the list has a shadow (#892).
    ["#/projects/2025-03-02-1015-example-app", [page.locator(".project-page"), page.locator(".things-list")]],
    // The Thing view of a `.thing.md` file (#1412).
    [
      "#/files/Projects/2025-03-02-1015-example-app/Write the release notes.thing.md",
      [page.getByRole("form", { name: "Fields of the Thing" })],
    ],
    ["#/schedules", [page.locator(".schedule-panel:visible").first()]],
    ["#/settings", [page.locator(".section-card").first()]],
    ["#/settings/engines", [page.getByRole("region", { name: "Actions that reach other people" })]],
    ["#/settings/devices", [page.getByRole("region", { name: "Computers" })]],
    ["#/settings/guide/reference", [page.locator(".guide-body")]],
    // The Life pages (#911): the list of each kind, and the page of an entity with its steps and files.
    ["#/cases", [page.locator(".life-card").first()]],
    ["#/people", [page.locator(".life-card").first()]],
    ["#/inventory", [page.locator(".life-card").first()]],
    ["#/pets", [page.locator(".life-card").first()]],
    ["#/periods", [page.locator(".life-card").first()]],
    [
      "#/cases/2026-05-15-phone-repair",
      [page.locator(".life-steps"), page.locator(".life-files"), page.locator(".things-list")],
    ],
  ];
  for (const [address, cards] of pages) {
    await page.goto(`/${address}`);
    if (address.startsWith("#/files")) {
      cards.push(page.getByRole("navigation", { name: "Favorites" }).getByRole("link", { name: "Notes" }));
    }
    // With no project open, a computer shows the home page of Projects beside the list (#840).
    if (address === "#/projects" && testInfo.project.name !== "phone") {
      cards.push(page.getByRole("region", { name: "Timeline" }));
    }
    // A phone shows the page of the project alone, with no list.
    if (address.startsWith("#/projects/2") && testInfo.project.name !== "phone") {
      cards.push(page.locator('button.project-card[aria-current="true"]'));
    }
    for (const card of cards) await expect(card).toBeVisible();
    expect(await cutShadows(page), address).toEqual([]);
  }

  // An open schedule: its card in the list has a shadow (#892), and its edit page has cards too (#891).
  // Its schedule would add a day line to the list above.
  const scheduleId = `shadow-${testInfo.project.name.replace(/\W+/g, "-").toLowerCase()}`;
  await page.request.post("/api/schedules", { data: { id: scheduleId, name: "Shadow", at: "07:30", text: "Hi." } });
  const openCard = page.locator('button.schedule-card[aria-current="true"]');
  await page.goto(`/#/schedules/${scheduleId}`);
  // A phone shows the page of the schedule alone, with no list.
  if (testInfo.project.name !== "phone") await expect(openCard).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  expect(await cutShadows(page), "schedule").toEqual([]);
  await page.goto(`/#/schedules/${scheduleId}/edit`);
  if (testInfo.project.name !== "phone") await expect(openCard).toBeVisible();
  await expect(page.getByRole("region", { name: "What it does" })).toBeVisible();
  expect(await cutShadows(page), "schedule edit").toEqual([]);
  await page.request.delete(`/api/schedules/${scheduleId}`);

  await page.goto("/#/files");
  await page.getByRole("searchbox", { name: "Search the vault" }).fill("list");
  await expect(page.getByRole("list", { name: "Search results" })).toBeVisible();
  expect(await cutShadows(page), "search").toEqual([]);
});

/** The colour of each asked point of the screen, read from a capture: Playwright gives no pixels itself. */
async function pixels(page: Page, points: readonly { x: number; y: number }[]): Promise<number[][]> {
  const capture = (await page.screenshot()).toString("base64");
  return page.evaluate(
    async ({ capture, points }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${capture}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      if (context === null) throw new Error("No canvas.");
      context.drawImage(image, 0, 0);
      const scale = image.width / innerWidth;
      return points.map(({ x, y }) => [
        ...context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data.slice(0, 3),
      ]);
    },
    { capture, points },
  );
}

test("The band under the composer shows no edge over a card that scrolls under it", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/chats/new");
  const composer = page.getByLabel("Message").first();
  // A tall message, so the chat scrolls and the answer can rest under the composer.
  await composer.fill(`long tide of words ${"so the chat scrolls, ".repeat(80)}`);
  await composer.press("Control+Enter");
  // The send morph and the working line move the page: wait until the answer ends.
  await expect(page.locator(".message.answer .answer-actions").first()).toBeVisible();
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((each) => each.playState !== "running" || each.effect?.getTiming().iterations === Infinity),
  );
  // The card of the answer rests across the top of the composer, as it does mid-scroll.
  const band = await page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>(".branches");
    const card = [...document.querySelectorAll<HTMLElement>(".message.answer")].at(-1);
    const box = document.querySelector<HTMLElement>(".composer-box");
    if (scroller === null || card === undefined || box === null) throw new Error("No chat.");
    scroller.scrollTop += card.getBoundingClientRect().bottom - box.getBoundingClientRect().top - 30;
    const composer = box.parentElement?.getBoundingClientRect();
    if (composer === undefined) throw new Error("No composer.");
    return { left: composer.left, right: composer.right, y: box.getBoundingClientRect().top - 4 };
  });
  const [outerLeft, innerLeft, innerRight, outerRight] = await pixels(page, [
    { x: band.left - 1, y: band.y },
    { x: band.left + 1, y: band.y },
    { x: band.right - 2, y: band.y },
    { x: band.right, y: band.y },
  ]);
  // The shadow of the card changes slowly from one point to the next. Only the side of a band makes a step.
  const step = (a: number[] = [], b: number[] = []): number =>
    Math.max(...a.map((value, index) => Math.abs(value - (b[index] ?? 0))));
  expect(step(outerLeft, innerLeft), "left side").toBeLessThanOrEqual(3);
  expect(step(outerRight, innerRight), "right side").toBeLessThanOrEqual(3);
});

test("The row of suggested replies does not cut the shadow of a chip (#1172)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/chats/new");
  const composer = page.getByLabel("Message").first();
  await composer.fill("my garden question");
  await composer.press("Control+Enter");
  await expect(page.getByRole("group", { name: "Suggested replies" }).getByRole("button").first()).toBeVisible();
  expect(await cutShadows(page)).toEqual([]);
});
