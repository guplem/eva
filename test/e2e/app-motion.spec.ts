import { expect, test, type Locator, type Page } from "@playwright/test";
import { newChat } from "./support/chat.ts";
import { logIn } from "./support/login.ts";
import { chooseFromMore, openEvaWork, openSettings } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

/** Drags a bottom sheet from its grab handle, slowly, so the release is no flick. */
async function dragSheet(page: Page, sheet: Locator, distance: number): Promise<void> {
  // The box of a sheet that still slides in is lower than its place.
  await expect(sheet).toHaveCSS("transform", "none");
  const box = await sheet.boundingBox();
  if (box === null) throw new Error("The sheet has no box.");
  const x = box.x + box.width / 2;
  const y = box.y + 12;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + distance, { steps: 20 });
  // A pause before the release, so the drag has no speed.
  await page.waitForTimeout(150);
  await page.mouse.up();
}

test("a drag down on the grab handle closes a sheet, as the Back button does (#1055)", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "A computer shows a box, not a sheet.");
  await logIn(page);
  await newChat(page);
  const rename = page.getByRole("dialog", { name: "Rename chat" });
  await chooseFromMore(page, "Rename");
  await expect(rename).toBeVisible();

  // A short drag springs the sheet back.
  await dragSheet(page, rename, 30);
  await expect(rename).toBeVisible();
  await expect(rename).toHaveCSS("transform", "none");

  // A changed title asks first, as with the Back button.
  await page.getByLabel("Chat title").fill("Draft");
  await dragSheet(page, rename, 300);
  const question = page.getByRole("dialog", { name: "Unsaved changes" });
  await expect(question).toBeVisible();
  // The question opens from Back itself, so a drag does not close it.
  await dragSheet(page, question, 300);
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Discard and close" }).click();
  await expect(rename).toHaveCount(0);

  await chooseFromMore(page, "Rename");
  await dragSheet(page, rename, 300);
  await expect(rename).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New chat");
});

test("a finger drags a sheet down to close it (#1055)", async ({ browser, baseURL }) => {
  test.skip(test.info().project.name !== "phone", "A computer shows a box, not a sheet.");
  const context = await browser.newContext({
    baseURL: baseURL ?? "",
    viewport: { width: 375, height: 812 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await logIn(page);
  await newChat(page);
  const rename = page.getByRole("dialog", { name: "Rename chat" });
  await chooseFromMore(page, "Rename");
  await expect(rename).toHaveCSS("transform", "none");
  const box = await rename.boundingBox();
  if (box === null) throw new Error("The sheet has no box.");
  // A real touch, so the browser decides about the scroll as on a phone.
  const touch = await context.newCDPSession(page);
  const x = box.x + box.width / 2;
  const at = (y: number): { x: number; y: number }[] => [{ x, y }];
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(box.y + 12) });
  for (let step = 1; step <= 20; step += 1) {
    await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(box.y + 12 + step * 15) });
  }
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(rename).toHaveCount(0);
  await context.close();
});

test("a closed menu and a closed dialog fade out as copies that take no input, and reduced motion leaves none (#1317)", async ({
  page,
}) => {
  // A browser that a test drives gets no copy, so that no other test finds a fading copy. This one asks for them.
  await page.addInitScript(() => localStorage.setItem("eva-exit-fade-in-tests", "on"));
  await logIn(page);
  await newChat(page);
  // A copy lives for about a tenth of a second. A watcher on the page sees each one, even when a slow machine skips the polls.
  const watchGhosts = (): Promise<void> =>
    page.evaluate(() => {
      const seen: { classes: string; hidden: string | null; inert: boolean; pointer: string }[] = [];
      Object.assign(window, { ghostsSeen: seen });
      new MutationObserver((changes) => {
        for (const change of changes)
          for (const added of change.addedNodes)
            if (added instanceof HTMLElement && added.classList.contains("exit-ghost"))
              seen.push({
                classes: added.className,
                hidden: added.getAttribute("aria-hidden"),
                inert: added.inert,
                pointer: getComputedStyle(added).pointerEvents,
              });
      }).observe(document.body, { childList: true, subtree: true });
    });
  const ghostsSeen = (): Promise<{ classes: string; hidden: string | null; inert: boolean; pointer: string }[]> =>
    page.evaluate(() => (window as unknown as { ghostsSeen: [] }).ghostsSeen);
  const more = page.getByRole("button", { name: "More actions" });
  const menu = page.getByRole("menu", { name: "Chat actions" });

  await watchGhosts();
  await more.click();
  await page.keyboard.press("Escape");
  // The real menu leaves at once. Only its copy fades.
  await expect(menu).toHaveCount(0);
  await expect.poll(async () => (await ghostsSeen()).length).toBe(1);
  const [menuGhost] = await ghostsSeen();
  expect(menuGhost?.classes).toContain("menu");
  expect(menuGhost?.hidden).toBe("true");
  expect(menuGhost?.inert).toBe(true);
  // A tap right after a close goes through the copy to the page below.
  expect(menuGhost?.pointer).toBe("none");
  await expect(page.locator(".exit-ghost")).toHaveCount(0);

  await chooseFromMore(page, "Rename");
  await page.getByLabel("Chat title").press("Escape");
  await expect
    .poll(async () => (await ghostsSeen()).some((ghost) => ghost.classes.includes("dialog-backdrop")))
    .toBe(true);
  await expect(page.locator(".exit-ghost")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await watchGhosts();
  await more.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await ghostsSeen()).toEqual([]);
});

test("a new page fades in, and reduced motion shows it at once (#1317)", async ({ page }) => {
  await logIn(page);
  await openEvaWork(page);
  // The page can replace its element, such as its loading shape, so each read finds the element again.
  const work = page.locator(".app-body > :last-child");
  await expect.poll(() => work.evaluate((element) => getComputedStyle(element).animationName)).toBe("page-in");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openSettings(page);
  const settings = page.locator(".app-body > :last-child");
  await expect.poll(() => settings.evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
});

test("the More actions menu works from the keyboard, and the focus never gets lost", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const more = page.getByRole("button", { name: "More actions" });
  const menu = page.getByRole("menu", { name: "Chat actions" });
  await more.click();
  await expect(menu.getByRole("menuitem", { name: "Rename", exact: true })).toBeFocused();
  await page.keyboard.press("End");
  await expect(menu.getByRole("menuitem", { name: "Delete chat" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Rename", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();

  await more.click();
  await page.keyboard.press("Tab");
  await expect(menu).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);

  await chooseFromMore(page, "Rename");
  await page.getByLabel("Chat title").press("Escape");
  await expect(more).toBeFocused();

  await chooseFromMore(page, "Delete chat");
  const keep = page.getByRole("dialog", { name: "Delete “New chat”?" }).getByRole("button", { name: "Keep" });
  await expect(keep).toBeFocused();
  await keep.click();
  await expect(more).toBeFocused();
});
