import { expect, test } from "@playwright/test";
import { chooseFileAction, chooseFileView, fileViews } from "./support/files.ts";
import { isOnTop } from "./support/layout.ts";
import { logIn } from "./support/login.ts";
import { chatsButton } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Files: the person edits a note, saves it in the vault, and sees it formatted again (issue 308)", async ({
  page,
}, testInfo) => {
  await logIn(page);
  const path = `Notes/${testInfo.project.name}-list.md`;
  await page.goto(`/#/files/${path}`);
  const file = page.getByRole("region", { name: "File text" });
  await expect(file.getByRole("heading", { name: "Shopping" })).toBeVisible();
  await file.getByRole("button", { name: "Edit" }).click();
  const editor = file.getByRole("textbox", { name: `Text of ${path}` });
  await expect(editor).toHaveValue("# Shopping\n\n- Milk\n");
  await editor.fill("# Shopping\n\n- Milk\n- Bread\n");
  await file.getByRole("button", { name: "Save" }).click();
  await expect(file.getByRole("listitem").filter({ hasText: "Bread" })).toBeVisible();
  await expect(editor).toHaveCount(0);
  // The core wrote the file: a reload reads it from the vault.
  await page.reload();
  await expect(file.getByRole("listitem").filter({ hasText: "Bread" })).toBeVisible();
});

test("Files: the person renames a note, and its new address opens it (issue 343, #1117)", async ({
  page,
}, testInfo) => {
  await logIn(page);
  const run = testInfo.project.name;
  await page.goto(`/#/files/Notes/${run}-draft.md`);
  const file = page.getByRole("region", { name: "File text" });
  await expect(file.getByRole("heading", { name: "Draft" })).toBeVisible();
  await chooseFileAction(page, "Rename");
  const dialog = page.getByRole("dialog", { name: `Rename ${run}-draft.md` });
  const field = dialog.getByRole("textbox", { name: "New name" });
  // Escape with a changed name asks first, and the question stays open.
  await field.fill(`${run}-other.md`);
  await field.press("Escape");
  const question = page.getByRole("dialog", { name: "Unsaved changes" });
  await expect(question.getByRole("button", { name: "Discard and close" })).toBeVisible();
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(field).toHaveValue(`${run}-other.md`);
  await field.fill("bad:name.md");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("A name cannot hold these characters")).toBeVisible();
  // On a phone, the toast and the sheet share the bottom of the screen, so the toast closes first.
  await page.getByRole("button", { name: "Close the message" }).click();
  await field.fill(`${run}-plan.md`);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(new RegExp(`#/files/Notes/${run}-plan\\.md$`));
  await expect(page.getByRole("heading", { name: `${run}-plan.md`, level: 1 })).toBeVisible();
  await expect(file.getByRole("heading", { name: "Draft" })).toBeVisible();
  // The core renamed the file: a reload reads it from the vault.
  await page.reload();
  await expect(file.getByRole("heading", { name: "Draft" })).toBeVisible();
});

test("Files: a save of a file that changed meanwhile asks to load it again (issue 308)", async ({ page }) => {
  await logIn(page);
  await page.route("**/api/files", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    return route.fulfill({
      status: 409,
      json: {
        error: "The file changed since you opened it. Load it again, then redo your change.",
        code: "file_changed",
      },
    });
  });
  await page.goto("/#/files/Notes/settings.json");
  const file = page.getByRole("region", { name: "File text" });
  await file.getByRole("button", { name: "Edit" }).click();
  await file.getByRole("textbox").fill("{}");
  await file.getByRole("button", { name: "Save" }).click();
  await expect(file.getByRole("alert")).toContainText("The file changed since you opened it.");
  await file.getByRole("button", { name: "Load again" }).click();
  await expect(file.getByRole("textbox")).toHaveValue('{"theme":"dark","size":2}');

  // Cancel drops the draft, so the error about its save goes too.
  await file.getByRole("textbox").fill("{}");
  await file.getByRole("button", { name: "Save" }).click();
  await expect(file.getByRole("alert")).toBeVisible();
  await file.getByRole("button", { name: "Cancel" }).click();
  await expect(file.getByRole("button", { name: "Edit" })).toBeVisible();
  await expect(file.getByRole("alert")).toHaveCount(0);
});

test("Files: an edit stays while the person goes to another folder or page, and a save says so (issue 308)", async ({
  page,
}) => {
  await logIn(page);
  // The save answers the file as it is, so the file stays the same for the other tests.
  let saves = 0;
  await page.route("**/api/files", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    saves += 1;
    await new Promise((resolve) => setTimeout(resolve, 300));
    const read = await route.fetch({ method: "GET", url: `${route.request().url()}?path=Notes%2Fsettings.json` });
    return route.fulfill({ response: read });
  });
  await page.goto("/#/files/Notes/settings.json");
  const file = page.getByRole("region", { name: "File text" });
  await file.getByRole("button", { name: "Edit" }).click();
  await file.getByRole("textbox").fill('{"theme":"light"}');
  await page.getByRole("navigation", { name: "Folder path" }).getByRole("link", { name: "Notes" }).click();
  await page.getByRole("button", { name: chatsButton }).click();
  // Files opens the folder that the person left (#1206).
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await expect(page).toHaveURL(/#\/files\/Notes$/);
  await page
    .getByRole("list", { name: "Contents of Notes" })
    .getByRole("link", { name: /settings/ })
    .click();
  await expect(file.getByRole("textbox")).toHaveValue('{"theme":"light"}');
  await file.getByRole("button", { name: "Save" }).dblclick();
  await expect(file.getByRole("textbox")).toHaveCount(0);
  expect(saves).toBe(1);
  await expect(file.getByRole("alert")).toHaveCount(0);
  await expect(file.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
});

test("Files: the raw view of a note colours its Markdown and folds each link address, and wrap still works (#1393)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Notes/Formats/field-guide.md");
  const file = page.getByRole("region", { name: "File text" });
  await expect(file.getByRole("heading", { name: "Field guide" })).toBeVisible();
  await chooseFileView(page, "Raw");
  const raw = file.locator("pre.raw-text");
  await expect(raw.locator(".raw-heading").first()).toHaveText("# Field guide\n");
  await expect(raw.locator(".raw-strong").filter({ hasText: "raised beds" })).toHaveCount(1);
  await expect(raw.locator(".raw-quote")).toHaveCount(1);
  await expect(raw.locator(".raw-code-span").filter({ hasText: "dry" })).toHaveCount(1);
  // The code of a fenced block has the colours of its language.
  await expect(raw.locator(".raw-code .code-keyword").filter({ hasText: "def" })).toHaveCount(1);

  // A link address shows as "…" until a tap.
  const fold = raw.getByRole("button", { name: "Show the address" });
  await expect(fold).toHaveText("…");
  // The button keeps the height of its line, also on a phone, so the lines of the text stay even.
  const chip = await fold.boundingBox();
  const lineHeight = await raw.evaluate((element) => Number.parseFloat(getComputedStyle(element).lineHeight));
  expect(chip?.height ?? 0).toBeLessThanOrEqual(lineHeight + 1);
  await fold.click();
  const address = raw.locator(".raw-fold-open");
  await expect(address).toHaveText("https://example.com/weather/forecast-for-the-garden");
  // The shown address is part of its line: it wraps as text does, and pushes no part of the line to a new row.
  const closing = raw
    .locator(".raw-line")
    .filter({ has: page.locator(".raw-fold-open") })
    .locator(".raw-marker", { hasText: ")" });
  const [addressEnd, closingTop] = await Promise.all([
    address.evaluate((element) => [...element.getClientRects()].at(-1)?.top ?? 0),
    closing.evaluate((element) => element.getBoundingClientRect().top),
  ]);
  expect(Math.round(closingTop)).toBe(Math.round(addressEnd));
  // A click on the open address folds it again.
  await address.click();
  await expect(fold).toHaveText("…");
  // The keyboard opens it too.
  await fold.focus();
  await page.keyboard.press("Enter");
  await expect(address).toHaveCount(1);
  await address.click();
  await expect(address).toHaveCount(0);

  // The wrap item of the menu works in the raw view too.
  await expect(raw).toHaveClass(/\bwrap\b/);
  await chooseFileAction(page, "Do not wrap long lines");
  await expect(raw).not.toHaveClass(/\bwrap\b/);
  await chooseFileAction(page, "Wrap long lines");
  await expect(raw).toHaveClass(/\bwrap\b/);
});

test("Files: Edit shows the coloured source of a note while the person types (#1393)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/files/Notes/Formats/field-guide.md");
  const file = page.getByRole("region", { name: "File text" });
  await file.getByRole("button", { name: "Edit" }).click();
  const editor = file.getByRole("textbox", { name: "Text of Notes/Formats/field-guide.md" });
  await expect(editor).toBeFocused();
  await expect(editor).toHaveAttribute("spellcheck", "false");
  const layer = file.locator(".raw-editor-layer");
  await expect(layer.locator(".raw-heading").first()).toHaveText("# Field guide\n");
  await expect(layer.locator(".raw-front-matter").first()).toHaveText("---\n");
  // The layer lies exactly under the text box, so each coloured glyph sits under its caret place.
  const [box, under] = await Promise.all([editor.boundingBox(), layer.boundingBox()]);
  expect(under).toEqual(box);
  // The editor fills the pane below the bar.
  const pane = await file.boundingBox();
  expect(Math.round((box?.width ?? 0) - (pane?.width ?? 0))).toBe(0);

  await editor.press("Control+End");
  await editor.pressSequentially("\n## Fresh part\n");
  await expect(layer.locator(".raw-heading").filter({ hasText: "## Fresh part" })).toHaveCount(1);
  await expect(file.getByRole("button", { name: "Save" })).toBeEnabled();
  await file.getByRole("button", { name: "Cancel" }).click();
  await expect(file.getByRole("heading", { name: "Field guide" })).toBeVisible();
});

test("Files: the bar of the editor and its menu stay over the coloured text (#1393)", async ({ page }) => {
  await logIn(page);
  // A low window makes the pane scroll, so the text passes under the bar.
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 1280, height: 420 });
  await page.goto("/#/files/Notes/Formats/field-guide.md");
  const file = page.getByRole("region", { name: "File text" });
  await file.getByRole("button", { name: "Edit" }).click();
  await expect(file.locator(".raw-editor-layer .raw-heading").first()).toBeVisible();
  await file.getByRole("button", { name: "More actions" }).click();
  const items = page.getByRole("menu", { name: "File actions" }).getByRole("menuitem");
  await expect(items.first()).toBeVisible();
  // The menu scrolls in a low window: bring each item into its view first.
  for (const item of await items.all()) {
    await item.scrollIntoViewIfNeeded();
    expect(await isOnTop(item)).toBe(true);
  }
  await page.keyboard.press("Escape");

  const cancel = file.getByRole("button", { name: "Cancel" });
  // The text box scrolls, and its coloured layer follows it.
  const scrolled = await file.locator("textarea.raw-editor-input").evaluate((element) => {
    element.scrollTop = 120;
    return element.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(0);
  expect(await isOnTop(cancel)).toBe(true);
});

test("Files: an open link address is text to select, and a copy of the raw view gives the source once (#1393)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Notes/Formats/field-guide.md");
  const file = page.getByRole("region", { name: "File text" });
  await chooseFileView(page, "Raw");
  const raw = file.locator("pre.raw-text");
  const url = "https://example.com/weather/forecast-for-the-garden";
  const copyOfView = (): Promise<string> =>
    raw.evaluate((element) => {
      const selection = window.getSelection();
      selection?.selectAllChildren(element);
      const text = selection?.toString() ?? "";
      selection?.removeAllRanges();
      return text;
    });
  const times = (text: string): number => text.split(url).length - 1;
  expect(times(await copyOfView())).toBe(1);
  await raw.getByRole("button", { name: "Show the address" }).click();
  const address = raw.locator(".raw-fold-open");
  await expect(address).toHaveText(url);
  expect(times(await copyOfView())).toBe(1);
  // A drag over the open address selects it, and leaves it open.
  const { first, last } = await address.evaluate((element) => {
    const rects = [...element.getClientRects()];
    const start = rects[0];
    const end = rects.at(-1);
    return {
      first: { x: (start?.left ?? 0) + 1, y: (start?.top ?? 0) + (start?.height ?? 0) / 2 },
      last: { x: (end?.right ?? 0) - 1, y: (end?.top ?? 0) + (end?.height ?? 0) / 2 },
    };
  });
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  await page.mouse.move(last.x, last.y, { steps: 5 });
  await page.mouse.up();
  await expect(address).toHaveCount(1);
  const selected = await page.evaluate(() => window.getSelection()?.toString() ?? "");
  expect(selected.length).toBeGreaterThan(url.length - 3);
  expect(url).toContain(selected);
  // It looks like the dim text of an address, not like a link of a web page.
  expect(await address.evaluate((element) => getComputedStyle(element).textDecorationLine)).toBe("none");
});

test("Files: a code file shows its colours in the raw view and in the editor, with no other view (#1393)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Notes/Formats/garden.py");
  const file = page.getByRole("region", { name: "File text" });
  await expect(file.locator("pre .code-keyword").filter({ hasText: "def" })).toHaveCount(1);
  await expect(file.locator("pre .code-comment")).toHaveText("# Each bed takes 4.5 liters.");
  // A code file has only its source, so the bar offers no other view.
  await expect(fileViews(page)).toHaveCount(0);

  await file.getByRole("button", { name: "Edit" }).click();
  const editor = file.getByRole("textbox", { name: "Text of Notes/Formats/garden.py" });
  const layer = file.locator(".raw-editor-layer");
  await expect(layer.locator(".code-keyword").filter({ hasText: "def" })).toHaveCount(1);
  await editor.press("Control+End");
  await editor.pressSequentially("# A new note\n");
  await expect(layer.locator(".code-comment").filter({ hasText: "# A new note" })).toHaveCount(1);
  await file.getByRole("button", { name: "Cancel" }).click();
});

test("Files: text typed while a save runs stays in the editor, as unsaved text", async ({ page }) => {
  await logIn(page);
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const sent: string[] = [];
  // The save answers without a write, so the file stays the same for the other tests.
  await page.route("**/api/files", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    const { text } = route.request().postDataJSON() as { text: string };
    sent.push(text);
    if (sent.length === 1) await held;
    const read = await route.fetch({ method: "GET", url: `${route.request().url()}?path=Notes%2Fsettings.json` });
    const file = (await read.json()) as Record<string, unknown>;
    return route.fulfill({ response: read, json: { ...file, text, version: `v${String(sent.length)}` } });
  });
  await page.goto("/#/files/Notes/settings.json");
  const file = page.getByRole("region", { name: "File text" });
  await file.getByRole("button", { name: "Edit" }).click();
  await file.getByRole("textbox").fill('{"first":1}');
  await file.getByRole("button", { name: "Save" }).click();
  await file.getByRole("textbox").fill('{"first":1,"second":2}');
  release();
  // Save is on again once the first save ended, because the new text has no save yet.
  await expect(file.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await expect(file.getByRole("textbox")).toHaveValue('{"first":1,"second":2}');
  await file.getByRole("button", { name: "Save", exact: true }).click();
  await expect(file.getByRole("button", { name: "Edit" })).toBeVisible();
  expect(sent).toEqual(['{"first":1}', '{"first":1,"second":2}']);
});

test("Files: an encryption that ends after the person left the file does not pull them back", async ({ page }) => {
  await logIn(page);
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/vault/secrets/encrypt-file", async (route) => {
    await held;
    await route.fulfill({ json: { path: "Notes/settings.json.eva-secret" } });
  });
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto("/#/files/Notes/settings.json");
  await chooseFileAction(page, "Encrypt");
  await expect(page.getByText("Encrypting and saving the file…").first()).toBeVisible();
  await page.goto("/#/projects");
  // The Files page is gone, and only its work goes on.
  await expect(page.getByRole("region", { name: "File text" })).toHaveCount(0);
  const answered = page.waitForResponse("**/api/vault/secrets/encrypt-file");
  release();
  await answered;
  // The Files entry of the navigation opens the new place of the file, not the address that is gone.
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("eva.lastPages")))
    .toContain("settings.json.eva-secret");
  await expect(page).toHaveURL(/#\/projects$/);
});
