import { type Locator, type Page } from "@playwright/test";

// The menus and views of the Files page.

/** Opens the "More actions" menu of the open file and picks an item. */
export async function chooseFileAction(page: Page, item: string): Promise<void> {
  await page
    .getByRole("region", { name: /^File (text|preview)$/ })
    .getByRole("button", { name: "More actions" })
    .click();
  await page.getByRole("menu", { name: "File actions" }).getByRole("menuitem", { name: item, exact: true }).click();
}

/** The Formatted / Raw control in the bar of the open file (#1393). */
export function fileViews(page: Page): Locator {
  return page.getByRole("region", { name: "File text" }).getByRole("group", { name: "File view" });
}

/** Picks the Formatted or the Raw view of the open file (#1393). */
export async function chooseFileView(page: Page, view: "Formatted" | "Raw"): Promise<void> {
  await fileViews(page).getByRole("button", { name: view, exact: true }).click();
}
