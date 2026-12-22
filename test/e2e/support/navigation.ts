import { expect, test, type Page } from "@playwright/test";

// Moving around the web app: the main navigation, the chat list, Settings and the More actions menu.

/** The Chats button. A chat of another test can add its unread count to the name. */
export const chatsButton = /^Chats(?: \d+ unread chats?)?$/;

/** Opens the page of Eva's work. A phone has no tab for it by default (#1034), so it opens the address there. */
export async function openEvaWork(page: Page): Promise<void> {
  if (test.info().project.name === "phone") await page.goto("/#/eva-work");
  else await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Eva's work" }).click();
}

/** Opens the list where a button hides it, such as on a phone. */
export async function openList(page: Page): Promise<void> {
  const menu = page.getByRole("button", { name: "Show the list" });
  if (test.info().project.name !== "phone") {
    if (await menu.isVisible()) await menu.click();
    return;
  }
  const close = page.getByRole("button", { name: "Close the list" });
  // Just after a page change, the button can be missing for a moment, and a late hashchange closes the list.
  await expect(async () => {
    if (!(await close.isVisible())) await menu.click({ timeout: 2_000 });
    await expect(close).toBeVisible({ timeout: 2_000 });
  }).toPass();
}

/** Opens the New chat page with the New chat button. The first message makes the chat. */
export async function clickNewChat(page: Page): Promise<void> {
  await openList(page);
  await page.getByRole("navigation", { name: "Chats" }).getByRole("button", { name: "New chat", exact: true }).click();
  // The page has an address, so Back from another page and a reload keep it.
  await expect(page).toHaveURL(/#\/chats\/new$/);
  await expect(page.getByRole("region", { name: "New chat", exact: true })).toBeVisible();
  await expect(page.locator(".sidebar .list-item[aria-current='true']")).toHaveCount(0);
}

/** Opens Settings, then a section by its card on the home page, which a phone shows too. */
export async function openSettings(page: Page, section?: string): Promise<void> {
  // Only the main navigation: a chat or a project in the list may also have "Settings" in its name.
  const nav = page.getByRole("navigation", { name: "Main" });
  if (test.info().project.name === "desktop") await nav.getByRole("button", { name: /^Settings/ }).click();
  else {
    // On a phone, the visor takes the place of Settings. It opens the home page, which has a gear (#761).
    await nav.locator(".main-nav-visor").click();
    await page
      .locator(".home-buttons")
      .getByRole("button", { name: /^Settings/ })
      .click();
  }
  const heading = page.getByRole("heading", { level: 1 });
  if (section === undefined) {
    await expect(heading).toHaveText("Settings");
    return;
  }
  const opener =
    section === "Setup"
      ? page.getByRole("button", { name: "See every step" })
      : page.locator(".section-card", { hasText: section });
  // Under load, a tap just after Settings opens can be lost while the page still draws, so it taps again.
  await expect(async () => {
    if ((await heading.textContent()) !== section) await opener.click({ timeout: 2_000 });
    await expect(heading).toHaveText(section, { timeout: 2_000 });
  }).toPass();
}

/** Opens the "More actions" menu of the chat header and picks an item. */
export async function chooseFromMore(page: Page, item: string): Promise<void> {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menu", { name: "Chat actions" }).getByRole("menuitem", { name: item, exact: true }).click();
}
