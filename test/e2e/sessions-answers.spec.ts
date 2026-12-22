import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { chatIdNamed, newAnsweredChat, newChat, waitUntilIdle, waitUntilNewestChatSeen } from "./support/chat.ts";
import { logIn } from "./support/login.ts";
import { clickNewChat } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("an answer keeps its line breaks, lists and paragraphs (#37)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("show me a list");
  await composer.press("Control+Enter");
  const answer = page.locator(".message.answer").first();
  await expect(answer.locator("li")).toHaveText(["first", "second"]);
  await expect(answer.locator("p")).toHaveText(["Two steps:", "Done."]);
});

test("a file that an answer sends shows as a download button, not as a marker (#581)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("hand me the parcel");
  await composer.press("Control+Enter");
  const answer = page.locator(".message.answer").first();
  await expect(answer.locator(".answer-body")).toHaveText("Here are the trips.");
  const button = answer.getByRole("button", { name: "Download 2027-trips.md" });
  await expect(button).toBeVisible();
  const download = page.waitForEvent("download");
  await button.click();
  expect((await download).suggestedFilename()).toBe("2027-trips.md");
});

test("an image that an answer sends shows small, and a tap shows it whole (#1302)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("frame the vista");
  await composer.press("Control+Enter");
  const answer = page.locator(".message.answer").first();
  const thumb = answer.getByRole("button", { name: "Show landscape.png" });
  await expect(thumb).toBeVisible();
  await expect(answer.getByRole("button", { name: "Download landscape.png" })).toHaveCount(0);
  await expect
    .poll(() => thumb.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  // The bubble loads a small copy, and only the tap loads the whole file (#1345).
  await expect(thumb.locator("img")).toHaveAttribute("src", /^\/api\/files\/thumbnail\?/);
  await thumb.click();
  const whole = page.getByRole("dialog", { name: "landscape.png" });
  await expect(whole.getByRole("img", { name: "landscape.png" })).toBeVisible();
  await expect(whole.getByRole("img", { name: "landscape.png" })).toHaveAttribute("src", /^\/api\/files\/download\?/);
  const download = page.waitForEvent("download");
  await whole.getByRole("button", { name: "Download landscape.png" }).click();
  expect((await download).suggestedFilename()).toBe("landscape.png");
  await page.keyboard.press("Escape");
  await expect(whole).toHaveCount(0);
});

test("the arrow keys and two buttons move between the images of a message (#1356)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("frame both vistas");
  await composer.press("Control+Enter");
  await page.locator(".message.answer").first().getByRole("button", { name: "Show landscape.png" }).click();
  const viewer = page.getByRole("dialog");
  await expect(viewer).toHaveAccessibleName("landscape.png");
  await expect(viewer.getByRole("button", { name: "Previous image" })).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("ArrowRight");
  await expect(viewer).toHaveAccessibleName("dusk.png");
  await expect(viewer.getByRole("img", { name: "dusk.png" })).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Next image" })).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(viewer).toHaveAccessibleName("landscape.png");
  await viewer.getByRole("button", { name: "Next image" }).click();
  await expect(viewer).toHaveAccessibleName("dusk.png");
  await viewer.getByRole("button", { name: "Previous image" }).click();
  await expect(viewer).toHaveAccessibleName("landscape.png");
  // One Back closes the viewer: a step between images adds no Back layer.
  await page.goBack();
  await expect(viewer).toHaveCount(0);
});

test("a message with one image shows no buttons to other images (#1356)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("frame the vista");
  await composer.press("Control+Enter");
  await page.locator(".message.answer").first().getByRole("button", { name: "Show landscape.png" }).click();
  const viewer = page.getByRole("dialog", { name: "landscape.png" });
  await expect(viewer.getByRole("img", { name: "landscape.png" })).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Next image" })).toHaveCount(0);
});

test("the full-screen image of a chat opens in Files (#1323)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("frame the vista");
  await composer.press("Control+Enter");
  await page.locator(".message.answer").first().getByRole("button", { name: "Show landscape.png" }).click();
  const whole = page.getByRole("dialog", { name: "landscape.png" });
  await whole.getByRole("button", { name: "Show landscape.png in Files" }).click();
  await expect(whole).toHaveCount(0);
  await expect(page).toHaveURL(/#\/files\/Media\/landscape\.png$/);
  await expect(
    page.getByRole("region", { name: "File preview" }).getByRole("img", { name: "landscape.png" }),
  ).toBeVisible();
});

test("an image that the person sends shows small in their bubble, and a tap shows it whole (#1302)", async ({
  page,
}) => {
  await logIn(page);
  await newChat(page);
  await page.locator(".composer input[type=file]:not([accept])").setInputFiles([
    {
      name: "view.png",
      mimeType: "image/png",
      buffer: readFileSync(new URL("demo-landscape.png", import.meta.url)),
    },
  ]);
  await expect(page.getByRole("list", { name: "Attached files" }).getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const message = page.locator(".message.user").last();
  const thumb = message.getByRole("button", { name: /^Show view-[0-9a-f]{12}\.png$/ });
  await expect(thumb).toBeVisible();
  await expect(message).not.toContainText("saved as");
  await expect
    .poll(() => thumb.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  await thumb.click();
  const whole = page.getByRole("dialog", { name: /^view-[0-9a-f]{12}\.png$/ });
  await expect(whole.getByRole("img")).toBeVisible();
  // The stored turn gives the bubble a new element, and the image stays open.
  await expect(page.locator(".message.answer").last()).toContainText("view-");
  await expect(whole.getByRole("img")).toBeVisible();
  await whole.getByRole("button", { name: "Close full screen" }).click();
  await expect(whole).toHaveCount(0);
  await waitUntilNewestChatSeen(page);
});

test("an answer links a vault path that exists, and leaves a missing one as code (#932)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("point at the journal");
  await composer.press("Control+Enter");
  const body = page.locator(".message.answer").first().locator(".answer-body");
  await expect(body.locator("code")).toHaveText(["2027-trips.md", "Paperwork/"]);
  await expect(body.locator("a.vault-link")).toHaveText(["2027-trips.md"]);
  await body.getByRole("link", { name: "2027-trips.md" }).click();
  await expect(page).toHaveURL(/#\/files\/Journal\/2027-trips\.md$/);
});

test("a vault link shows its path in the tooltip, and its menu opens it in a new tab or copies the path (#1205)", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("point at the journal");
  await composer.press("Control+Enter");
  const body = page.locator(".message.answer").first().locator(".answer-body");
  const link = body.getByRole("link", { name: "2027-trips.md" });
  await expect(link).not.toHaveAttribute("title");
  // A screen reader reads the path too, with no hover (#1205).
  await expect(link).toHaveAttribute("aria-description", "Journal/2027-trips.md");
  // The menu belongs to the links only: the rest of the answer stays selectable.
  expect(await body.evaluate((element) => getComputedStyle(element).userSelect)).not.toBe("none");
  if (test.info().project.name === "desktop") {
    await link.hover();
    await expect(page.getByRole("tooltip")).toHaveText("Journal/2027-trips.md");
  }

  const menu = page.getByRole("menu", { name: "Actions of “Journal/2027-trips.md”" });
  await link.click({ button: "right" });
  await expect(menu.getByRole("group", { name: "Journal/2027-trips.md" })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Copy the path" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Journal/2027-trips.md");

  // A long press on a phone opens the same menu, and its lift opens nothing.
  const box = await link.boundingBox();
  const at = { clientX: (box?.x ?? 0) + 5, clientY: (box?.y ?? 0) + 5, pointerType: "touch", bubbles: true };
  await link.dispatchEvent("pointerdown", at);
  await expect(menu.getByRole("group", { name: "Journal/2027-trips.md" })).toBeVisible();
  // The menu shows the path, so the long press shows no tooltip over it.
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await link.dispatchEvent("pointerup", at);
  await link.dispatchEvent("click", at);
  await expect(page).not.toHaveURL(/#\/files\//);

  const opened = context.waitForEvent("page");
  await menu.getByRole("menuitem", { name: "Open in a new tab" }).click();
  await expect(await opened).toHaveURL(/#\/files\/Journal\/2027-trips\.md$/);
  await expect(page).not.toHaveURL(/#\/files\//);

  await link.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Open", exact: true }).click();
  await expect(page).toHaveURL(/#\/files\/Journal\/2027-trips\.md$/);
});

test("a vault link of a live answer keeps the browser's menu, and gets Eva's menu when the turn ends (#1205)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("a live vault link");
  await composer.press("Control+Enter");
  // Each token of a live answer replaces its links, so a menu would close as soon as it opens.
  const live = page.locator(".msg:has(.working) a.vault-link");
  await expect(live).toHaveText("2027-trips.md");
  const opened = await live.evaluate((link) => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 });
    link.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(opened).toBe(false);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page
    .getByRole("region", { name: "Eva asks for permission" })
    .getByRole("button", { name: "Allow once" })
    .click();
  // The live answer has no menu of Eva. Its stored answer takes its place when the turn ends.
  await expect(page.locator(".message.answer.live")).toHaveCount(0);
  const stored = page.locator(".message.answer").first().getByRole("link", { name: "2027-trips.md" });
  await stored.click({ button: "right" });
  await expect(page.getByRole("menu", { name: "Actions of “Journal/2027-trips.md”" })).toBeVisible();
});

test("a vault link's menu closes when its link leaves the page, as when its path turns out missing (#1205)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("point at the journal");
  await composer.press("Control+Enter");
  const link = page.locator(".message.answer").first().getByRole("link", { name: "2027-trips.md" });
  await link.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Actions of “Journal/2027-trips.md”" });
  await expect(menu).toBeVisible();
  await link.evaluate((element) => element.remove());
  await expect(menu).toHaveCount(0);
});

test("a usage warning shows under the chat after its answer (issue #67)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("near the limit");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText("near the limit");
  await expect(page.getByRole("status").filter({ hasText: "usage limit" })).toContainText(
    /You used 86% of your 5-hour usage limit\. It resets (at|on) /,
  );
});

test("a notice stays on its turn after the turn ends and after a reload, apart from the answer (issue 157)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("what is on my calendar");
  await composer.press("Control+Enter");
  const answer = page.locator(".message.answer").first();
  await expect(answer).toContainText("No calendar today.");
  const note = page.locator(".turn-note").filter({ hasText: 'MCP server "google"' });
  await expect(note).toBeVisible();
  await page.reload();
  await expect(answer).toContainText("No calendar today.");
  await expect(note).toBeVisible();
  await expect(answer).not.toContainText("MCP server");
});

test("the answer shows its words while the engine writes them, then the whole text (issue 117)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("stream it");
  await composer.press("Control+Enter");
  const answer = page.locator(".msg:has(.working)");
  await expect(answer).toContainText("Streaming the words of this answer");
  await expect(answer).not.toContainText("to end it.");
  await page
    .getByRole("region", { name: "Eva asks for permission" })
    .getByRole("button", { name: "Allow once" })
    .click();
  await expect(page.locator(".msg", { hasText: "More words to end it." })).toBeVisible();
  await expect(answer).toHaveCount(0);
});

test("Copy copies the text of an answer", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn(page);
  const title = await newAnsweredChat(page, "Copy me");
  const answer = page.locator(".message.answer").first();
  await answer.getByRole("button", { name: "Copy" }).click();
  await expect(answer.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(title);
});

test("a right click on a message keeps the browser's menu, so a phone can select its text (#1200)", async ({
  page,
}) => {
  await logIn(page);
  const title = await newAnsweredChat(page, "Browser menu");
  const chatId = await chatIdNamed(page, title);
  await waitUntilIdle(page, chatId);

  // Eva drops no menu of her own on a message: the buttons under an answer give its actions.
  for (const message of [page.locator(".message.user").first(), page.locator(".message.answer").first()]) {
    const kept = await message.evaluate((element) => {
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 20 });
      element.dispatchEvent(event);
      return !event.defaultPrevented;
    });
    expect(kept).toBe(true);
  }
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("a code block of an answer gets its Copy button when the turn ends, and copies the exact code (#587)", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("a code block");
  await composer.press("Control+Enter");
  // A live answer changes with each token, so its block has no button yet.
  const live = page.locator(".msg:has(.working)");
  await expect(live.locator(".code-box pre")).toContainText("echo one");
  await expect(live.getByRole("button", { name: "Copy the code" })).toHaveCount(0);
  await page
    .getByRole("region", { name: "Eva asks for permission" })
    .getByRole("button", { name: "Allow once" })
    .click();
  const box = page.locator(".message.answer .code-box").first();
  const copy = box.getByRole("button", { name: "Copy the code" });
  await copy.click();
  await expect(box.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("echo one && echo <two>");
  // A selection by hand across the answer takes the code, not the button's word.
  const selected = await page
    .locator(".message.answer .answer-body")
    .first()
    .evaluate((body) => {
      getSelection()?.selectAllChildren(body);
      return getSelection()?.toString() ?? "";
    });
  expect(selected).toContain("echo one");
  expect(selected).not.toContain("Cop");
});

test("a quote of an answer gets a Copy button that copies its text with its line breaks (#1201)", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("send me a quote");
  await composer.press("Control+Enter");
  const answer = page.locator(".message.answer .answer-body").first();
  // The inner quote has no button of its own, so the buttons do not stack.
  const copy = answer.getByRole("button", { name: "Copy the quote" });
  await expect(copy).toHaveCount(1);
  await copy.click();
  await expect(answer.getByRole("button", { name: "Copied" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe("Hello team,\nthe demo is ready.\n\nfirst\nsecond\n\nan inner quote");
});
