import { expect, test, type Locator, type Page } from "@playwright/test";
import { chooseFileAction, chooseFileView, fileViews, openFolderMenu } from "./support/files.ts";
import { rightClickInView } from "./support/layout.ts";
import { logIn } from "./support/login.ts";
import { openSettings } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

/** Opens the menu of the open folder, from the header, and picks an item. */
async function chooseFolderAction(page: Page, item: string): Promise<void> {
  await openFolderMenu(page);
  await page.getByRole("menu", { name: "Folder actions" }).getByRole("menuitem", { name: item, exact: true }).click();
}

test("Files: folders open, a Markdown file shows formatted or raw, and Back returns to the last folder (issue 253)", async ({
  page,
}) => {
  await logIn(page);
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const list = (name: string): Locator => page.getByRole("list", { name: `Contents of ${name}` });
  await list("Vault").getByRole("link", { name: "Projects" }).click();
  await list("Projects").getByRole("link", { name: "Example app" }).click();
  await list("2025-03-02-1015-example-app")
    .getByRole("link", { name: /AGENTS/ })
    .click();
  const file = page.getByRole("region", { name: "File text" });
  await expect(file.getByRole("heading", { name: "Example app" })).toBeVisible();
  // Formatted is the default view (#1393).
  await expect(fileViews(page).getByRole("button", { name: "Formatted" })).toHaveAttribute("aria-pressed", "true");
  await chooseFileView(page, "Raw");
  await expect(fileViews(page).getByRole("button", { name: "Raw" })).toHaveAttribute("aria-pressed", "true");
  await expect(file.getByRole("heading", { name: "Example app" })).toHaveCount(0);
  // The raw view colours the whole source, the front matter too.
  await expect(file.locator(".raw-heading")).toHaveText("# Example app\n");
  await expect(file.locator(".raw-heading .raw-marker")).toHaveText("# ");
  await expect(file.locator(".raw-front-matter").filter({ hasText: "status: active" })).toHaveCount(1);
  // The address holds the path, so a reload keeps the file and Back goes up a folder.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "AGENTS.md" })).toBeVisible();
  // Each time a file opens, it shows formatted again.
  await expect(file.getByRole("heading", { name: "Example app" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
  await page.getByRole("navigation", { name: "Folder path" }).getByRole("link", { name: "Vault" }).click();
  await expect(list("Vault").getByRole("link", { name: ".eva" })).toBeVisible();
  await expect(list("Vault").getByRole("link", { name: ".git", exact: true })).toHaveCount(0);
});

test("Files: a right click on a row copies its real name, its vault path or its path on this computer", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn(page);
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const list = (name: string): Locator => page.getByRole("list", { name: `Contents of ${name}` });
  await list("Vault").getByRole("link", { name: "Projects" }).click();
  const row = list("Projects").getByRole("link", { name: "Example app" });
  const copied = (): Promise<string> => page.evaluate(() => navigator.clipboard.readText());

  await rightClickInView(row);
  await page.getByRole("menuitem", { name: "Copy name" }).click();
  // The row shows a smart name. The copy is the name on disk.
  expect(await copied()).toBe("2025-03-02-1015-example-app");
  await expect(page.getByText("Copied.")).toBeVisible();

  await rightClickInView(row);
  await page.getByRole("menuitem", { name: "Copy path in the vault" }).click();
  expect(await copied()).toBe("Projects/2025-03-02-1015-example-app");

  await rightClickInView(row);
  await page.getByRole("menuitem", { name: "Copy full path on this computer" }).click();
  expect(await copied()).toMatch(/[\\/]Projects[\\/]2025-03-02-1015-example-app$/);
  // The right click opens no page.
  await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
});

test("Files: the person makes a folder and a file, duplicates the file and deletes both from the menus (#1117)", async ({
  page,
}, testInfo) => {
  const box = `${testInfo.project.name}-box`;
  await logIn(page);
  await page.goto("/#/files/Notes");
  await chooseFolderAction(page, "New folder");
  const folderDialog = page.getByRole("dialog", { name: "New folder" });
  await folderDialog.getByRole("textbox", { name: "Name" }).fill(box);
  await folderDialog.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(new RegExp(`#/files/Notes/${box}$`));
  await expect(page.getByText("This folder is empty.")).toBeVisible();

  // A right click on the empty part of a folder makes a new file there.
  await rightClickInView(page.getByText("This folder is empty."));
  await page
    .getByRole("menu", { name: `Actions for ${box}` })
    .getByRole("menuitem", { name: "New file" })
    .click();
  const fileDialog = page.getByRole("dialog", { name: "New file" });
  await fileDialog.getByRole("textbox", { name: "Name" }).fill("idea.md");
  await fileDialog.getByRole("button", { name: "Save" }).click();
  // The new file opens in the editor, so the person types at once.
  const file = page.getByRole("region", { name: "File text" });
  const editor = file.getByRole("textbox", { name: `Text of Notes/${box}/idea.md` });
  await editor.fill("# Idea\n");
  await file.getByRole("button", { name: "Save" }).click();
  await expect(file.getByRole("heading", { name: "Idea" })).toBeVisible();

  await page.goto(`/#/files/Notes/${box}`);
  const list = page.getByRole("list", { name: `Contents of ${box}` });
  await rightClickInView(list.getByRole("link", { name: /^idea/ }));
  await page.getByRole("menu", { name: "Actions for idea.md" }).getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(list.getByRole("link", { name: /idea copy/ })).toBeVisible();

  page.once("dialog", (question) => {
    expect(question.message()).toContain("Delete idea copy.md?");
    void question.accept();
  });
  await rightClickInView(list.getByRole("link", { name: /idea copy/ }));
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(list.getByRole("link", { name: /idea copy/ })).toHaveCount(0);

  // A delete of the open folder goes up to its folder.
  page.once("dialog", (question) => void question.accept());
  await chooseFolderAction(page, "Delete");
  await expect(page).toHaveURL(/#\/files\/Notes$/);
  await expect(page.getByRole("list", { name: "Contents of Notes" }).getByRole("link", { name: box })).toHaveCount(0);
});

test("Files: the search finds a name, then the text inside a file, and a match opens", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/files");
  const field = page.getByRole("searchbox", { name: "Search the vault" });
  await field.fill("trips");
  const results = page.getByRole("list", { name: "Search results" });
  // Other tests can leave a copy of the file in a clone (#706), so only the Journal match counts.
  await expect(results.getByRole("link").filter({ hasText: "Journal" })).toHaveCount(1);
  await field.fill("Shopping");
  await expect(page.getByText("No file or folder has this name.")).toBeVisible();
  // A switch shows its state by its shape, so the option reads as one that turns on (#1165).
  const inside = page.getByRole("switch", { name: "Search inside files" });
  await expect(inside).toHaveAttribute("aria-checked", "false");
  // The option sits in the search pill, on the line of the text, also on a phone.
  const fieldBox = await field.boundingBox();
  const insideBox = await inside.boundingBox();
  expect(insideBox?.y ?? 0).toBeLessThan((fieldBox?.y ?? 0) + (fieldBox?.height ?? 0));
  expect(insideBox?.y ?? 0).toBeGreaterThanOrEqual((fieldBox?.y ?? 0) - (insideBox?.height ?? 0));
  // A tap on the words turns the switch on too.
  await page.locator(".files-search").getByText("Inside files", { exact: true }).click();
  await expect(inside).toHaveAttribute("aria-checked", "true");
  // The ring of the pill means "you can type": a click on the switch does not light it.
  await expect(page.locator(".files-search .search-field")).toHaveCSS("outline-style", "none");
  const match = results.getByRole("link").filter({ hasText: "# Shopping" }).first();
  await expect(match).toContainText("Line 1:");
  await match.click();
  await expect(page).toHaveURL(/#\/files\/Notes\/.+-list\.md$/);
  await expect(field).toHaveValue("");
  await expect(page.getByRole("region", { name: "File text" })).toBeVisible();
});

test("Files: a button counts the notes that link to the open file, and lists them (#992)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/files/Methods/Small%20steps.md");
  const button = page.getByRole("button", { name: "Notes that link here: 2" });
  await expect(button).toHaveText("2");
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Linked from" });
  const list = dialog.getByRole("list", { name: "Notes that link here" });
  await expect(list.getByRole("link")).toHaveCount(2);
  await expect(list.getByRole("link").filter({ hasText: "Weekly review" })).toContainText("[[Small steps]]");
  await list.getByRole("link").filter({ hasText: "Garden" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/#\/files\/Journal\/2027-garden\.md$/);
  await expect(page.getByRole("button", { name: "Notes that link here: 0" })).toBeVisible();
});

test("Files: a path that the core tidies still shows its folder (issue 253)", async ({ page }) => {
  await logIn(page);
  // The page keeps `Projects\`, and the core answers for `Projects`.
  await page.goto("/#/files/Projects%5C");
  await expect(page.getByRole("list", { name: "Contents of Projects\\" })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Example app/ })).toBeVisible();
});

test("Files: smart names show a project title and a date pill, and Real shows the real names (issue 429)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Journal");
  const row = page.getByRole("list", { name: "Contents of Journal" }).getByRole("link", { name: /trips/ });
  await expect(row.locator(".files-name-text")).toHaveText("trips");
  await expect(row.locator(".files-date")).toHaveText("2027");
  await expect(row.locator(".files-badge")).toHaveText("MD");
  await expect(row).toHaveAttribute("data-tooltip", "2027-trips.md");

  await page.goto("/#/files/Projects/2025-03-02-1015-example-app");
  const path = page.getByRole("navigation", { name: "Folder path" });
  await expect(path.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
  await expect(path.locator(".files-date")).toHaveText("2 Mar 2025, 10:15");
  // A phone shows no tooltip, so the real name stays in view.
  await expect(path.locator(".files-real-name")).toHaveText("Real name: 2025-03-02-1015-example-app");

  await openSettings(page, "Personalize");
  await page.getByRole("group", { name: "File names" }).getByRole("button", { name: "Real" }).click();
  await page.goto("/#/files/Journal");
  await expect(page.getByRole("link", { name: "2027-trips.md" })).toBeVisible();
  await expect(page.locator(".files-date")).toHaveCount(0);
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app");
  await expect(page.getByRole("heading", { level: 1, name: "2025-03-02-1015-example-app" })).toBeVisible();
  await expect(page.locator(".files-real-name")).toHaveCount(0);
});

test("Files: Try again reads a folder again after a failed read (issue 253)", async ({ page }) => {
  await logIn(page);
  let failNext = true;
  await page.route("**/api/files?path=Projects", async (route) => {
    if (!failNext) return route.continue();
    failNext = false;
    return route.fulfill({ status: 500, json: { error: "Eva failed to handle the request." } });
  });
  await page.goto("/#/files/Projects");
  await expect(page.getByRole("alert").filter({ hasText: "Eva failed to handle the request." })).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("link", { name: /^Example app/ })).toBeVisible();
});

test("Files: the person stars a note, it shows first on the page, and a tap opens it (issue 349)", async ({
  page,
}, testInfo) => {
  await logIn(page);
  const name = `${testInfo.project.name}-list.md`;
  await page.goto(`/#/files/Notes/${name}`);
  const favorites = page.getByRole("navigation", { name: "Favorites" });
  await expect(page.getByRole("region", { name: "File text" })).toBeVisible();
  await page.getByRole("button", { name: "Add to favorites" }).click();
  await expect(page.getByRole("button", { name: "Remove from favorites" })).toHaveAttribute("aria-pressed", "true");
  await expect(favorites.getByRole("link", { name })).toHaveAttribute("aria-current", "page");

  // The favorites live in the vault, so they stay after a reload, on any folder of the page.
  await page.goto("/#/files/Projects");
  await page.reload();
  await favorites.getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await page.getByRole("button", { name: "Remove from favorites" }).click();
  await expect(page.getByRole("button", { name: "Add to favorites" })).toBeVisible();
  await expect(favorites.getByRole("link", { name })).toHaveCount(0);
});

test("Files: a folder column scrolls to the open entry, deep in a long list", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone shows only the last column.");
  const names = Array.from({ length: 60 }, (_, index) => `folder-${String(index).padStart(2, "0")}`);
  await page.route("**/api/files?path=Docs", (route) =>
    route.fulfill({
      json: { kind: "folder", path: "Docs", entries: names.map((name) => ({ name, kind: "folder", size: null })) },
    }),
  );
  await page.route("**/api/files?path=Docs%2Ffolder-55", (route) =>
    route.fulfill({ json: { kind: "folder", path: "Docs/folder-55", entries: [] } }),
  );
  await logIn(page);
  await page.goto("/#/files/Docs/folder-55");
  const open = page.getByRole("list", { name: "Contents of Docs" }).getByRole("link", { name: "folder-55" });
  await expect(open).toHaveAttribute("aria-current", "true");
  await expect(open).toBeInViewport();
});

test("Files: a favorite that is gone shows as missing, and the person removes it (issue 349)", async ({ page }) => {
  await logIn(page);
  const stored = [{ path: "Old/gone.md", name: "gone.md", kind: "missing" }];
  await page.route("**/api/files/favorites", async (route) => {
    if (route.request().method() === "GET") await route.fulfill({ json: stored });
    else await route.fulfill({ json: [] });
  });
  await page.goto("/#/files");
  const favorites = page.getByRole("navigation", { name: "Favorites" });
  await expect(favorites.getByText("Missing")).toBeVisible();
  await favorites.getByRole("button", { name: "Remove gone.md from favorites" }).click();
  await expect(favorites).toHaveCount(0);
});

test("Files: a file and a folder download from their menus, and a failed download says why", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app/AGENTS.md");
  const file = page.getByRole("region", { name: "File text" });
  await expect(file.getByRole("heading", { name: "Example app" })).toBeVisible();
  const fileDownload = page.waitForEvent("download");
  await chooseFileAction(page, "Download");
  expect((await fileDownload).suggestedFilename()).toBe("AGENTS.md");
  // The menu closes as the download starts, so the error shows under the file bar.
  await page.route("**/api/files/download?path=Projects%2F2025-03-02-1015-example-app%2FAGENTS.md", (route) =>
    route.fulfill({ status: 409, json: { error: "The file changed while Eva read it." } }),
  );
  await chooseFileAction(page, "Download");
  await expect(file.getByRole("alert").filter({ hasText: "The file changed" })).toBeVisible();

  await page.goto("/#/files/Projects");
  const folderDownload = page.waitForEvent("download");
  await chooseFolderAction(page, "Download as zip");
  expect((await folderDownload).suggestedFilename()).toBe("Projects.zip");

  await page.route("**/api/files/download?path=Projects", (route) =>
    route.fulfill({ status: 409, json: { error: "This is larger than 200 MB, so Eva does not download it." } }),
  );
  await chooseFolderAction(page, "Download as zip");
  await expect(page.getByRole("alert").filter({ hasText: "larger than 200 MB" })).toBeVisible();
});

test("Files: a search result for the open file closes the search and shows the file", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/files/Notes/settings.json");
  const file = page.getByRole("region", { name: "File text" });
  await expect(file).toBeVisible();
  await page.getByRole("searchbox", { name: "Search the vault" }).fill("settings.json");
  await page.getByRole("list", { name: "Search results" }).locator('a[href="#/files/Notes/settings.json"]').click();
  await expect(file).toBeVisible();
  await expect(page.getByRole("searchbox", { name: "Search the vault" })).toHaveValue("");
});
