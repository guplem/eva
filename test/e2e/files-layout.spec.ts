import { expect, test, type Locator, type Page } from "@playwright/test";
import { chooseFileAction } from "./support/files.ts";
import { logIn } from "./support/login.ts";
import { openSettings } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Files: a wide screen shows each folder of the path as a column, and the file can fill the page (issue 308)", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone shows the last column alone.");
  await logIn(page);
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app/AGENTS.md");
  const vaultList = page.getByRole("list", { name: "Contents of Vault" });
  const file = page.getByRole("region", { name: "File text" });
  await expect(vaultList).toBeVisible();
  await expect(page.getByRole("list", { name: "Contents of Projects" })).toBeVisible();
  await expect(file.getByRole("heading", { name: "Example app" })).toBeVisible();
  // The open folder of each column is marked, so the path shows at a glance.
  await expect(vaultList.getByRole("link", { name: "Projects" })).toHaveAttribute("aria-current", "true");
  await chooseFileAction(page, "Make the file large");
  await expect(vaultList).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(vaultList).toBeVisible();
  await chooseFileAction(page, "Make the file large");
  // Escape closes the open menu first, and the file stays large.
  const more = file.getByRole("button", { name: "More actions" });
  await more.click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu", { name: "File actions" })).toHaveCount(0);
  await expect(vaultList).toBeHidden();
  await chooseFileAction(page, "Make the file small");
  await expect(vaultList).toBeVisible();
  // A choice from the keyboard keeps the focus on the menu button, so the person goes on from there.
  await more.focus();
  await page.keyboard.press("Enter");
  // The menu opens with the focus on its first item.
  await expect(page.getByRole("menuitem", { name: "Add to favorites" })).toBeFocused();
  await page.getByRole("menuitem", { name: "Make the file large" }).focus();
  await page.keyboard.press("Enter");
  await expect(vaultList).toBeHidden();
  await expect(more).toBeFocused();
  // A tap outside only closes the menu: the person picked nothing, so the focus stays where the tap left it.
  await more.click();
  await file.locator(".files-file-bar > .files-size").click();
  await expect(page.getByRole("menu", { name: "File actions" })).toHaveCount(0);
  await expect(more).not.toBeFocused();
});

test("Files: a file shows its type in colour, and a long name loses the part that the person picks", async ({
  page,
}) => {
  const name = "Quarterly report for the board meeting of the year, final version.pdf";
  await page.route("**/api/files?path=Docs", (route) =>
    route.fulfill({
      json: {
        kind: "folder",
        path: "Docs",
        entries: [
          { name, kind: "file", size: 1234 },
          { name: "Makefile", kind: "file", size: 10 },
        ],
      },
    }),
  );
  await logIn(page);
  await page.goto("/#/files/Docs");
  // The badge shows the type, so a smart name drops the extension.
  const row = page
    .getByRole("list", { name: "Contents of Docs" })
    .getByRole("link", { name: name.replace(/\.pdf$/, "") });
  await expect(row).toHaveAttribute("data-tooltip", name);
  await expect(row.locator(".files-badge.type-red")).toHaveText("PDF");
  // The middle gives way by default, so the start and the end stay.
  await expect(page.locator("html")).toHaveAttribute("data-file-name-cut", "middle");
  await expect(row.locator(".files-name-tail")).toHaveText(/version$/);
  const headIsCut = await row
    .locator(".files-name-head")
    .evaluate((element) => element.scrollWidth > element.clientWidth);
  expect(headIsCut).toBe(true);
  await openSettings(page, "Personalize");
  await page.getByRole("group", { name: "Long file names" }).getByRole("button", { name: "End" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-file-name-cut", "end");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-file-name-cut", "end");
});

/** The width inside the padding: the row of columns has padding for the shadows of its cards. */
function contentWidth(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  });
}

test("Files: a wide column takes at least a quarter of the row", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone shows the last column alone.");
  await logIn(page);
  await page.goto("/#/files/Projects");
  const row = page.locator(".files-columns");
  const column = page.locator(".files-pane").filter({ has: page.getByRole("list", { name: "Contents of Vault" }) });
  await expect(column).toBeVisible();
  const rowWidth = await contentWidth(row);
  const columnWidth = (await column.boundingBox())?.width ?? 0;
  expect(columnWidth).toBeGreaterThanOrEqual(rowWidth / 4 - 16);
});

test("Files: an open file takes at least two fifths of the row", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone shows the last column alone.");
  await logIn(page);
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app/AGENTS.md");
  const row = page.locator(".files-columns");
  const file = page.getByRole("region", { name: "File text" });
  await expect(file).toBeVisible();
  const rowWidth = await contentWidth(row);
  const fileWidth = (await file.boundingBox())?.width ?? 0;
  // The gaps take a few pixels.
  expect(fileWidth).toBeGreaterThanOrEqual((rowWidth * 2) / 5 - 24);
});

/** Waits until the column is the given width, give or take the rounding of a pixel. */
async function expectWidth(column: Locator, expected: number): Promise<void> {
  await expect.poll(async () => Math.abs(((await column.boundingBox())?.width ?? 0) - expected)).toBeLessThanOrEqual(1);
}

/** Drags the divider sideways by the offset, in steps, as a hand does. */
async function dragDivider(page: Page, divider: Locator, offset: number): Promise<void> {
  // A wider column can make the row scroll. A divider near the edge of the window leaves no room for the drag.
  await divider.evaluate((element) => element.closest(".files-columns")?.scrollTo({ left: 0 }));
  const box = await divider.boundingBox();
  if (box === null) throw new Error("The divider has no box.");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + offset, y, { steps: 5 });
  await page.mouse.up();
}

test("Files: a drag of a divider resizes only the column at its left (issue 626)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone shows the last column alone.");
  await logIn(page);
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app");
  const column = (name: string): Locator =>
    page.locator(".files-pane").filter({ has: page.getByRole("list", { name: `Contents of ${name}` }) });
  const vault = column("Vault");
  const others = [column("Projects"), column("2025-03-02-1015-example-app")];
  const divider = page.getByRole("separator", { name: "Resize the column Vault" });
  await expect(divider).toBeVisible();
  const usual = (await vault.boundingBox())?.width ?? 0;
  const otherWidths = await Promise.all(others.map(async (other) => (await other.boundingBox())?.width ?? 0));

  await dragDivider(page, divider, 60);
  await expectWidth(vault, usual + 60);
  for (const [index, other] of others.entries()) await expectWidth(other, otherWidths[index] ?? 0);

  // A column never gets narrower than its minimum.
  await dragDivider(page, divider, -300);
  await expectWidth(vault, 180);

  // A click is not a drag, so the arrow keys move the divider right after it.
  await divider.click();
  await page.keyboard.press("ArrowRight");
  await expectWidth(vault, 196);

  // Enter and a double click give the usual width again.
  await page.keyboard.press("Enter");
  await expectWidth(vault, usual);
  await dragDivider(page, divider, 60);
  await expectWidth(vault, usual + 60);
  await divider.dblclick();
  await expectWidth(vault, usual);

  // A drag shows no tooltip over the columns that it moves.
  const box = await divider.boundingBox();
  if (box === null) throw new Error("The divider has no box.");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 5 });
  await page.waitForTimeout(800);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.mouse.up();
  await divider.dblclick();
  await expectWidth(vault, usual);

  // A reload forgets the width.
  await dragDivider(page, divider, 60);
  await expectWidth(vault, usual + 60);
  await page.reload();
  await expect(divider).toBeVisible();
  await expectWidth(vault, usual);
});

test("Files: a quick button makes the file large or small, and the large file hides the search and favorites (issue 733)", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone shows the file alone already.");
  await logIn(page);
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app/AGENTS.md");
  const file = page.getByRole("region", { name: "File text" });
  const vaultList = page.getByRole("list", { name: "Contents of Vault" });
  const search = page.getByRole("searchbox", { name: "Search the vault" });
  // A favorite makes the bar show, so the test can see it hide.
  await page.getByRole("button", { name: "Add to favorites" }).click();
  const favorites = page.getByRole("navigation", { name: "Favorites" });
  await expect(favorites).toBeVisible();
  await expect(search).toBeVisible();
  await file.getByRole("button", { name: "Make the file large" }).click();
  await expect(vaultList).toBeHidden();
  await expect(search).toBeHidden();
  await expect(favorites).toBeHidden();
  await file.getByRole("button", { name: "Make the file small" }).click();
  await expect(vaultList).toBeVisible();
  await expect(search).toBeVisible();
  await expect(favorites).toBeVisible();
  await page.getByRole("button", { name: "Remove from favorites" }).click();
});

test("Files: the one folder view, the large file and a phone show no divider (issue 626)", async ({
  page,
}, testInfo) => {
  await logIn(page);
  if (testInfo.project.name !== "phone") {
    await page.goto("/#/files/Projects/2025-03-02-1015-example-app/AGENTS.md");
    await expect(page.getByRole("separator", { name: "Resize the column Vault" })).toBeVisible();
    await chooseFileAction(page, "Make the file large");
    await expect(page.getByRole("separator")).toHaveCount(0);
    await openSettings(page, "Personalize");
    await page.getByRole("group", { name: "Files view" }).getByRole("button", { name: "One folder" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-files-view", "single");
  }
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app");
  await expect(page.getByRole("list", { name: "Contents of 2025-03-02-1015-example-app" })).toBeVisible();
  await expect(page.getByRole("separator")).toHaveCount(0);
});

test("Files: the one folder view shows only the open folder, and the path leads back", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone always shows one folder.");
  await logIn(page);
  await openSettings(page, "Personalize");
  await page.getByRole("group", { name: "Files view" }).getByRole("button", { name: "One folder" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-files-view", "single");
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app/AGENTS.md");
  const file = page.getByRole("region", { name: "File text" });
  await expect(file.getByRole("heading", { name: "Example app" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Contents of Vault" })).toBeHidden();
  await file.getByRole("button", { name: "More actions" }).click();
  await expect(
    page.getByRole("menu", { name: "File actions" }).getByRole("menuitem", { name: "Download" }),
  ).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Make the file large" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("navigation", { name: "Folder path" }).getByRole("link", { name: "Projects" }).click();
  await expect(page.getByRole("list", { name: "Contents of Projects" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Contents of Vault" })).toBeHidden();
  await expect(page.getByText("Open a file to see it here.")).toBeHidden();
});

test("Files: a phone shows only the open folder (issue 308)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "A wide screen shows every column.");
  await logIn(page);
  await page.goto("/#/files/Projects");
  await expect(page.getByRole("list", { name: "Contents of Projects" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Contents of Vault" })).toBeHidden();
  // The file fills the phone already, so its menu has no large item.
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app/AGENTS.md");
  await page
    .getByRole("region", { name: /^File (text|preview)$/ })
    .getByRole("button", { name: "More actions" })
    .click();
  await expect(
    page.getByRole("menu", { name: "File actions" }).getByRole("menuitem", { name: "Download" }),
  ).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Make the file large" })).toHaveCount(0);
});

test("Files: on a phone, the buttons leave the folder name room for whole words", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "A wide screen has room for the path and the buttons.");
  await logIn(page);
  await page.goto("/#/files/Projects");
  const path = page.getByRole("navigation", { name: "Folder path" });
  const name = path.getByRole("heading", { name: "Projects" });
  await expect(name).toBeVisible();
  await expect(page.locator(".files-header").getByRole("button", { name: "More actions" })).toBeVisible();
  // A squeezed name breaks after each letter, so its box gets tall and narrow.
  const box = await name.boundingBox();
  const lineHeight = await name.evaluate((element) => Number.parseFloat(getComputedStyle(element).lineHeight));
  expect(box?.height ?? 0).toBeLessThan(lineHeight * 1.5);
  const parent = path.getByRole("link", { name: "Vault" });
  const parentBox = await parent.boundingBox();
  expect(parentBox?.height ?? 0).toBeLessThan(lineHeight * 1.5);
});

test("Files: on a phone, the parent folders take one line that shows the nearest parent (#1165)", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "A wide screen has room for the whole path.");
  await logIn(page);
  await page.goto("/#/files/Life/Periods/2019-09-01-example-university-study/Period.md");
  const path = page.getByRole("navigation", { name: "Folder path" });
  const name = path.getByRole("heading", { name: "Period.md" });
  await expect(name).toBeVisible();
  const parents = path.getByRole("link");
  await expect(parents).toHaveCount(4);
  const tops = await parents.evaluateAll((links) => links.map((link) => Math.round(link.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  // The open name takes the next line, under the parents.
  const nameBox = await name.boundingBox();
  expect(nameBox?.y ?? 0).toBeGreaterThan(tops[0] ?? 0);
  // The line starts at its end, so the nearest parent shows in full without a scroll.
  const trail = path.locator(".files-trail");
  const trailBox = await trail.boundingBox();
  const nearestBox = await parents.last().boundingBox();
  expect(nearestBox?.x ?? 0).toBeGreaterThanOrEqual((trailBox?.x ?? 0) - 1);
  expect((nearestBox?.x ?? 0) + (nearestBox?.width ?? 0)).toBeLessThanOrEqual(
    (trailBox?.x ?? 0) + (trailBox?.width ?? 0) + 1,
  );
});

test("Files: on a wide screen, the header buttons are just after the name (#1577)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone keeps the buttons at the right edge.");
  await logIn(page);
  const path = page.getByRole("navigation", { name: "Folder path" });
  const header = page.locator(".files-header");
  const edges = async (left: Locator, right: Locator): Promise<number> => {
    const before = await left.boundingBox();
    const after = await right.boundingBox();
    return (after?.x ?? Infinity) - ((before?.x ?? 0) + (before?.width ?? 0));
  };
  await page.goto("/#/files/Projects");
  const star = header.getByRole("button", { name: "Add to favorites" });
  await expect(star).toBeVisible();
  expect(await edges(path.getByRole("heading", { name: "Projects" }), star)).toBeLessThan(24);
});

test("Files: on a wide screen, a real name under the name does not push the buttons away (#1577)", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone keeps the buttons at the right edge.");
  await logIn(page);
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app");
  const path = page.getByRole("navigation", { name: "Folder path" });
  // The smart name takes the date from the folder, so the real name shows on a second line.
  await expect(path.getByText("Real name:")).toBeAttached();
  const star = page.locator(".files-header").getByRole("button", { name: "Add to favorites" });
  await expect(star).toBeVisible();
  const date = await path.locator(".files-date").boundingBox();
  const button = await star.boundingBox();
  expect((button?.x ?? Infinity) - ((date?.x ?? 0) + (date?.width ?? 0))).toBeLessThan(24);
});

test("Files: with a mouse, a right click on the name opens the folder menu, with no button (#1579)", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone keeps the button.");
  await logIn(page);
  await page.goto("/#/files");
  const header = page.locator(".files-header");
  const search = page.getByRole("searchbox", { name: "Search the vault" });
  const root = header.getByRole("heading", { name: "Vault" });
  await expect(page.getByRole("list", { name: "Contents of Vault" })).toBeVisible();
  await expect(header.getByRole("button", { name: "More actions" })).toBeHidden();
  await expect(root).toHaveCSS("user-select", "text");
  const rootSearch = await search.boundingBox();
  // The vault folder has no row, so the name is its only element. The keyboard opens the menu too.
  await root.focus();
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", { name: "Folder actions" });
  await expect(menu.getByRole("menuitem", { name: "Download as zip" })).toBeVisible();
  await page.keyboard.press("Escape");
  await root.click({ button: "right" });
  await expect(menu.getByRole("menuitem", { name: "New folder" })).toBeVisible();
  await page.keyboard.press("Escape");
  // With no button, the header keeps its height, so the page does not jump between folders.
  await page.goto("/#/files/Projects");
  await expect(header.getByRole("button", { name: "Add to favorites" })).toBeVisible();
  expect((await search.boundingBox())?.y).toBe(rootSearch?.y);
});
