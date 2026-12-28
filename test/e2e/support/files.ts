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

/** The control in the bar of the open file: Formatted and Raw (#1393), and Form for a Thing (#1570). */
export function fileViews(page: Page): Locator {
  return page.getByRole("region", { name: "File text" }).getByRole("group", { name: "File view" });
}

/** Picks a view of the open file. Only a Thing has Form. */
export async function chooseFileView(page: Page, view: "Formatted" | "Form" | "Raw"): Promise<void> {
  await fileViews(page).getByRole("button", { name: view, exact: true }).click();
}

/**
 * Opens the menu of the open folder from the header of the Files page. With a mouse on a wide screen
 * the header has no button, so a right click on the name opens it (#1579).
 */
export async function openFolderMenu(page: Page): Promise<void> {
  const header = page.locator(".files-header");
  await header.getByRole("heading", { level: 1 }).waitFor();
  const button = header.getByRole("button", { name: "More actions" });
  if ((page.viewportSize()?.width ?? 0) <= 760) await button.click();
  else await header.getByRole("heading", { level: 1 }).click({ button: "right" });
  await page.getByRole("menu", { name: "Folder actions" }).waitFor();
}
