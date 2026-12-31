import { expect, test, type Locator, type Page } from "@playwright/test";
import { chatIdNamed, newAnsweredChat, newChat } from "./support/chat.ts";
import { expectPillOn } from "./support/layout.ts";
import { logIn } from "./support/login.ts";
import { clickNewChat, openSettings } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

/** Waits until the element is the given height, give or take the rounding of a pixel. */
async function expectHeight(element: Locator, expected: number): Promise<void> {
  await expect
    .poll(async () => Math.abs(((await element.boundingBox())?.height ?? 0) - expected))
    .toBeLessThanOrEqual(1);
}

/** Drags the handle up by the offset, in steps, as a hand does. A negative offset drags it down. */
async function dragHandleUp(page: Page, handle: Locator, offset: number): Promise<void> {
  const box = await handle.boundingBox();
  if (box === null) throw new Error("The handle has no box.");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - offset, { steps: 5 });
  await page.mouse.up();
}

test("a drag of the handle sets the tallest height of the message box (issue 660)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  const handle = page.getByRole("separator", { name: "Height of the text" });
  // A short message has nothing to resize.
  await box.fill("Hello Eva");
  await expect(handle).toHaveCount(0);

  const long = Array.from({ length: 40 }, (_, line) => `Line ${String(line + 1)}`).join("\n");
  await box.fill(long);
  await expect(handle).toBeVisible();
  const usual = (await box.boundingBox())?.height ?? 0;

  await dragHandleUp(page, handle, 100);
  await expectHeight(box, usual + 100);
  await dragHandleUp(page, handle, -200);
  await expectHeight(box, usual - 100);

  // Each browser keeps the height after a reload.
  await page.reload();
  await page.getByRole("textbox", { name: "Message" }).fill(long);
  await expectHeight(box, usual - 100);

  // A double click gives the usual height back.
  await handle.dblclick();
  await expectHeight(box, usual);

  // A box whose text does not scroll yet keeps its limit: ArrowUp raises the limit, not the height of the text.
  await box.fill(long.split("\n").slice(0, 6).join("\n"));
  await expect(handle).toBeVisible();
  await handle.focus();
  await page.keyboard.press("ArrowUp");
  await box.fill(long);
  await expectHeight(box, usual + 16);
});

test("a short window folds the message box to one row, and + opens every setting of the row (#943)", async ({
  page,
}) => {
  await logIn(page);
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: viewport?.width ?? 1280, height: 440 });
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  await expect(page.locator(".composer-box.folded")).toHaveCount(1);
  // The row of chips folds away: the engine chip is in the + menu now.
  await expect(page.locator(".composer-row")).toHaveCount(0);
  await box.fill("Words for a short window");
  await box.focus();
  // The menu reads the engines when it opens. The check of the Engine choice below waits for that read.
  const engines = page.waitForResponse("**/api/settings/setup");
  await page.getByRole("button", { name: "Attach and settings" }).click();
  const menu = page.getByRole("dialog", { name: "Attach and settings" });
  // Each source opens its own picker, so a phone opens the camera or the gallery directly (#1164).
  for (const [name, accept, capture] of [
    ["Camera", "image/*", "environment"],
    ["Photos", "image/*,video/*", null],
    ["Files", null, null],
  ] as const) {
    const chooser = page.waitForEvent("filechooser");
    await menu.getByRole("button", { name }).click();
    const input = (await chooser).element();
    expect(await input.getAttribute("accept")).toBe(accept);
    expect(await input.getAttribute("capture")).toBe(capture);
    await page.getByRole("button", { name: "Attach and settings" }).click();
  }
  // A line separates each part of the menu: the sources, the text actions, the saved prompts and the engine.
  await expect(menu.locator(".menu-divider")).not.toHaveCount(0);
  await expect(menu.getByRole("button", { name: "Polish" })).toBeVisible();
  // Each item has its own icon, in the column of the sources' icons, and the model is one compact control (#1314).
  await expect(menu.locator(".composer-actions button:not(:has(.icon))")).toHaveCount(0);
  await expectPillOn(menu.getByRole("group", { name: "Model" }), "Smart");
  // The demo finds one engine, and one engine is no choice.
  await engines;
  await expect(menu.getByRole("group", { name: "Engine" })).toHaveCount(0);
  await expect(menu.getByRole("slider", { name: "Effort" })).toBeVisible();
  // The tap keeps the focus in the text, so a phone keyboard stays open.
  await expect(box).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  // A saved prompt from the + menu goes at the cursor, not at the end.
  await box.press("Home");
  for (const _letter of "Words") await box.press("ArrowRight");
  await page.getByRole("button", { name: "Attach and settings" }).click();
  await menu.getByRole("button", { name: "Summary" }).click();
  await expect(menu).toHaveCount(0);
  await expect(box).toHaveValue(/^Words.+ for a short window$/s);

  // A tall window keeps the row of chips, as before.
  await page.setViewportSize({ width: viewport?.width ?? 1280, height: viewport?.height ?? 720 });
  await expect(page.locator(".composer-box.folded")).toHaveCount(0);
  await expect(page.locator(".composer-row .chip-picker > .chip")).toBeVisible();
});

test("a text too long for the box opens a large editor, and Send from it sends (#943)", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  const editor = page.getByRole("button", { name: "Open the large editor" });
  await box.fill("A short line");
  await expect(editor).toHaveCount(0);
  const long = Array.from({ length: 30 }, (_, line) => `Row ${String(line + 1)} of a long note`).join("\n");
  await box.fill(long);
  const usual = (await box.boundingBox())?.height ?? 0;
  await editor.click();
  await expect(page.getByRole("button", { name: "Close the large editor" })).toBeVisible();
  await expect.poll(async () => (await box.boundingBox())?.height ?? 0).toBeGreaterThan(usual + 50);
  await expect(box).toBeFocused();
  // Escape gives the box back.
  await page.keyboard.press("Escape");
  await expect(editor).toBeVisible();
  await editor.click();
  await box.press("Control+Enter");
  await expect(page.locator(".message.user").first()).toContainText("Row 30 of a long note");
  await expect(page.getByRole("button", { name: "Close the large editor" })).toHaveCount(0);
});

test("Enter and Shift+Enter start a new line, and only Ctrl+Enter sends (#1040)", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("First line");
  await box.press("Enter");
  await box.press("Shift+Enter");
  await box.pressSequentially("Third line");
  await expect(box).toHaveValue("First line\n\nThird line");
  await expect(page.locator(".message.user")).toHaveCount(0);
  await box.press("Control+Enter");
  await expect(page.locator(".message.user").first()).toContainText("Third line");
  await expect(box).toHaveValue("");
});

test("Settings makes Enter send, and Shift+Enter then starts a new line (#1061)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/settings/personalize/send-key");
  const card = page.getByRole("region", { name: "Send key", exact: true });
  const choices = card.getByRole("group", { name: "Send with" });
  await expect(choices.getByRole("button", { name: "Ctrl+Enter" })).toHaveAttribute("aria-pressed", "true");
  await choices.getByRole("button", { name: "Enter", exact: true }).click();
  await expect(choices.getByRole("button", { name: "Enter", exact: true })).toHaveAttribute("aria-pressed", "true");
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("First line");
  await box.press("Shift+Enter");
  await box.pressSequentially("Second line");
  await expect(box).toHaveValue("First line\nSecond line");
  await expect(page.locator(".message.user")).toHaveCount(0);
  await box.press("Enter");
  await expect(page.locator(".message.user").first()).toContainText("Second line");
  await expect(box).toHaveValue("");
});

test("Settings turns every send key off, and then only the send button sends (#1097)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/settings/personalize/send-key");
  const choices = page.getByRole("region", { name: "Send key", exact: true }).getByRole("group", { name: "Send with" });
  const shiftEnter = choices.getByRole("button", { name: "Shift+Enter" });
  await shiftEnter.click();
  await expect(shiftEnter).toHaveAttribute("aria-pressed", "true");
  await expect(choices.getByRole("button", { name: "Ctrl+Enter" })).toHaveAttribute("aria-pressed", "true");
  await shiftEnter.click();
  await choices.getByRole("button", { name: "Ctrl+Enter" }).click();
  for (const chip of await choices.getByRole("button").all())
    await expect(chip).toHaveAttribute("aria-pressed", "false");
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("Only the button");
  await box.press("Control+Enter");
  await box.press("Enter");
  await expect(page.locator(".message.user")).toHaveCount(0);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator(".message.user").first()).toContainText("Only the button");
});

test("a half-written message shows on another device, live and after a reload (issue 652)", async ({
  page,
  browser,
}) => {
  await logIn(page);
  const title = await newAnsweredChat(page, "Unsent text across devices");
  const address = `/#/chat/${await chatIdNamed(page, title)}`;
  // A second browser stands in for the phone.
  const phoneContext = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const phone = await phoneContext.newPage();
  await logIn(phone);
  await phone.goto(address);
  await expect(phone.getByRole("heading", { level: 1 })).toHaveText(title);
  await page.getByLabel("Message").first().fill("Started on the computer");
  await expect(phone.getByLabel("Message").first()).toHaveValue("Started on the computer");
  await phone.getByLabel("Message").first().fill("Finished on the phone");
  await page.reload();
  await expect(page.getByLabel("Message").first()).toHaveValue("Finished on the phone");
  // A clear, such as at a send, reaches every device.
  await phone.getByLabel("Message").first().fill("");
  await expect(page.getByLabel("Message").first()).toHaveValue("");
  await phoneContext.close();
});

test("the message box menu polishes the typed text, puts a saved prompt at the cursor, and lists both in Settings (#661)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  const menuButton = page.getByRole("button", { name: "Text actions and saved prompts" });
  // Every device shares the unsent text of a new chat, so the run of the other size can leave some.
  await composer.fill("");
  // An empty box has nothing to rewrite, so Polish shows turned off.
  await menuButton.click();
  const polish = page.getByRole("menuitem", { name: "Polish" });
  await expect(polish).toHaveAttribute("aria-disabled", "true");
  // The row says why (#1314).
  await expect(polish.locator(".menu-hint")).toHaveText("Type first");
  await expect(page.getByRole("group", { name: "Text actions" })).toBeVisible();
  await page.keyboard.press("Escape");
  await composer.fill("helo wrld");
  await menuButton.click();
  await page.getByRole("menuitem", { name: "Polish" }).click();
  // The demo engine marks the rewritten text, and Eva sends nothing.
  await expect(composer).toHaveValue("Helo wrld. (polished)");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(composer).toHaveValue("helo wrld");

  await composer.click();
  await composer.press("Control+Home");
  await menuButton.click();
  await page.getByRole("menuitem", { name: "Summary" }).click();
  await expect(composer).toHaveValue("Can you give me a summary of everything that we did so far?helo wrld");
  await composer.fill("");

  await openSettings(page, "Personalize");
  const card = page.getByRole("region", { name: "Message box menu" });
  await expect(card.getByText("Polish", { exact: true })).toBeVisible();
  await expect(card.getByText("Summary", { exact: true })).toBeVisible();
});

test("a rewrite that comes after the person left the chat and typed again never replaces the new text", async ({
  page,
}) => {
  await logIn(page);
  await newChat(page);
  const other = page.url();
  await newChat(page);
  const chat = page.url();
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/composer-menu/text-actions/run", async (route) => {
    await held;
    await route.fulfill({ json: { text: "The rewrite" } });
  });
  const box = page.getByRole("textbox", { name: "Message" }).first();
  await box.fill("old text");
  await page
    .getByRole("button", { name: /^(Text actions and saved prompts|Attach and settings)$/ })
    .first()
    .click();
  await page
    .getByRole("menuitem", { name: "Polish" })
    .or(page.getByRole("button", { name: "Polish" }))
    .click();
  await page.goto(other);
  await expect(box).toHaveValue("");
  await page.goto(chat);
  await expect(box).toHaveValue("old text");
  await box.fill("old text and new words");
  const answered = page.waitForResponse("**/api/composer-menu/text-actions/run");
  release();
  await answered;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(box).toHaveValue("old text and new words");
});
