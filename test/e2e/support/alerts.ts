import { expect, type Locator, type Page } from "@playwright/test";

// The notification center.

/** Opens the home page with the visor, and returns its bell (#761). */
export async function openHomeBell(page: Page): Promise<Locator> {
  await page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor").click();
  await expect(page).toHaveURL(/#\/home$/);
  return page.locator(".home-buttons").getByRole("button", { name: /^Notifications/ });
}

/** Opens the notification center with the bell of the home page (#761). */
export async function openCenter(page: Page): Promise<void> {
  await (await openHomeBell(page)).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Notifications");
}
