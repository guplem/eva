import { expect, test, type Page } from "@playwright/test";
import { tellEvaText } from "../../src/frontends/web/client/pages/page-frames.ts";
import { demoChartPage } from "./demo-pages.ts";
import { logIn } from "./support/login.ts";

/**
 * Save and Pin of a page of a chat (#1130) in a real browser. Each test sketches a page with a name
 * of its own: a saved page outlives its test, and the tests share one demo server.
 */

/** Sends one message in a new chat, and waits for the page of the answer. */
async function sketch(page: Page, name: string): Promise<void> {
  await page.goto("/#/chats/new");
  const composer = page.getByLabel("Message").first();
  await composer.fill(`sketch the stroll ${name}`);
  await composer.press("Control+Enter");
  await expect(
    page.frameLocator(`.message.answer iframe[aria-label="Page: ${name}"]`).locator('body[data-ready="true"]'),
  ).toBeVisible();
}

/** Taps Save under the page of the first answer, and confirms the folder that the chooser starts with. */
async function saveHere(page: Page, name: string): Promise<void> {
  await page
    .locator(".message.answer")
    .first()
    .getByRole("button", { name: `Save to files: ${name}` })
    .click();
  await page
    .getByRole("dialog", { name: `Save ${name}` })
    .getByRole("button", { name: "Save here" })
    .click();
}

function isPhone(page: Page): boolean {
  return (page.viewportSize()?.width ?? 0) <= 760;
}

test("Save keeps a page, which shows that it is saved after a reload, and Remove makes it gone", async ({ page }) => {
  await logIn(page);
  await sketch(page, "kept-stroll");
  const answer = page.locator(".message.answer").first();
  const save = answer.getByRole("button", { name: "Save to files: kept-stroll" });
  await expect(save).toHaveText("Save to files");
  await save.click();
  // The chooser starts at Eva's own folder, so one more tap saves there.
  const chooser = page.getByRole("dialog", { name: "Save kept-stroll" });
  await expect(chooser.getByRole("radio", { name: /Eva's pages/ })).toBeChecked();
  await expect(save).toHaveText("Save to files");
  await chooser.getByRole("button", { name: "Save here" }).click();
  const saved = answer.getByRole("button", { name: "Saved to files: kept-stroll" });
  await expect(saved).toHaveText("Saved to files");
  // The message after the save says where the page is, and opens it in Files.
  const toast = page.locator(".toast").filter({ hasText: ".eva/pages" });
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Show in Files" }).click();
  await expect(page).toHaveURL(/#\/files\/\.eva\/pages\/kept-stroll\.html$/);
  await page.goBack();
  await page.reload();
  await expect(saved).toHaveText("Saved to files");
  await expect(
    page.frameLocator('.message.answer iframe[aria-label="Page: kept-stroll"]').locator('body[data-ready="true"]'),
  ).toBeVisible();

  await saved.click();
  await page.getByRole("menuitem", { name: "Show in Files" }).click();
  await expect(page).toHaveURL(/#\/files\/\.eva\/pages\/kept-stroll\.html$/);
  await page.goBack();
  await saved.click();
  await page.getByRole("menuitem", { name: "Remove the saved page" }).click();
  const question = page.getByRole("dialog", { name: "Remove kept-stroll?" });
  await question.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(answer.locator(".page-note")).toHaveText(
    "This page is gone. Eva deletes a page that nobody saved after 7 days.",
  );
});

test("Pin shows the page beside the chat, keeps it after a reload, and shows Eva's change after her answer", async ({
  page,
}) => {
  await logIn(page);
  await sketch(page, "pinned-stroll");
  await page.getByRole("button", { name: "Pin pinned-stroll beside the chat" }).click();
  // Pin also saves the page.
  await expect(page.getByRole("button", { name: "Saved to files: pinned-stroll" })).toBeVisible();
  const pinned = isPhone(page)
    ? page.getByRole("group", { name: "Pinned page" })
    : page.getByRole("complementary", { name: "Pinned page: pinned-stroll" });
  await expect(pinned).toBeVisible();
  if (!isPhone(page)) {
    const column = page.frameLocator('.pinned-page iframe[aria-label="Page: pinned-stroll"]');
    await expect(column.locator('body[data-ready="true"]')).toBeVisible();
    await expect(column.getByText("Goal 8k")).toBeVisible();
  }

  // The page stays in view while the chat goes on, and the column shows Eva's change by itself.
  const composer = page.getByLabel("Message").first();
  await composer.fill("raise the stroll goal of pinned-stroll");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").getByText("The goal is now 10,000 steps.")).toBeVisible();
  await expect(pinned).toBeVisible();
  if (!isPhone(page))
    await expect(
      page.frameLocator('.pinned-page iframe[aria-label="Page: pinned-stroll"]').getByText("Goal 10k"),
    ).toBeVisible();

  await page.reload();
  await expect(pinned).toBeVisible();
  await pinned.getByRole("button", { name: "Unpin pinned-stroll" }).click();
  await expect(pinned).toHaveCount(0);
  // Unpin keeps the saved file.
  await expect(page.getByRole("button", { name: "Saved to files: pinned-stroll" }).first()).toBeVisible();
});

test("on a phone the pinned page is a bar above the message box, and a tap opens it in full screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await logIn(page);
  await sketch(page, "phone-stroll");
  await page.getByRole("button", { name: "Pin phone-stroll beside the chat" }).click();
  const bar = page.getByRole("group", { name: "Pinned page" });
  await expect(bar).toBeVisible();
  await expect(page.locator(".pinned-page")).toHaveCount(0);
  // The bar sits right above the message box.
  const barBox = await bar.boundingBox();
  const boxBox = await page.locator(".composer-box").boundingBox();
  expect((barBox?.y ?? 0) + (barBox?.height ?? 0)).toBeLessThanOrEqual(boxBox?.y ?? 0);
  await bar.getByRole("button", { name: "Open phone-stroll in full screen" }).click();
  const full = page.getByRole("dialog", { name: "phone-stroll" });
  await expect(full.locator("iframe")).toBeVisible();
  await page.goBack();
  await expect(full).toHaveCount(0);
});

test("a computer keeps the chat readable: the column has limits, and the details cover it when both do not fit", async ({
  page,
}) => {
  test.skip(isPhone(page), "A phone shows the bar.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await logIn(page);
  await sketch(page, "wide-stroll");
  await page.getByRole("button", { name: "Pin wide-stroll beside the chat" }).click();
  const column = page.getByRole("complementary", { name: "Pinned page: wide-stroll" });
  await expect(column).toBeVisible();
  const chatWidth = async (): Promise<number> => (await page.locator(".layout > .main").boundingBox())?.width ?? 0;
  expect(await chatWidth()).toBeGreaterThanOrEqual(480);

  // The divider makes the column wider, but never takes the chat below its width.
  const divider = page.getByRole("separator", { name: "Width of the pinned page" });
  const before = (await column.boundingBox())?.width ?? 0;
  await divider.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await column.boundingBox())?.width ?? 0).toBeGreaterThan(before);
  for (let step = 0; step < 30; step += 1) await page.keyboard.press("ArrowLeft");
  expect(await chatWidth()).toBeGreaterThanOrEqual(480);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await column.boundingBox())?.width ?? 0).toBe(400);

  // At 1280 px the details open over the column, and the column stays under them.
  await page.getByRole("button", { name: "Show the chat details" }).click();
  await expect(page.locator(".layout.details-over-pin .chat-panel")).toBeVisible();
  await expect(column).toBeAttached();
  await page.getByRole("button", { name: "Hide the chat details" }).click();
  await expect(page.locator(".layout .chat-panel")).toHaveCount(0);

  // A narrow window shows the bar instead of the column.
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(column).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Pinned page" })).toBeVisible();
});

/** The pinned page as a device shows it: a column on a computer, a bar on a phone. */
function pinnedOf(page: Page, name: string): ReturnType<Page["getByRole"]> {
  return isPhone(page)
    ? page.getByRole("group", { name: "Pinned page" })
    : page.getByRole("complementary", { name: `Pinned page: ${name}` });
}

test("a pin on one device shows on another at once, and Unpin there takes it away here", async ({ page }) => {
  await logIn(page);
  await sketch(page, "shared-stroll");
  const address = page.url();
  const other = await page.context().newPage();
  await other.setViewportSize(page.viewportSize() ?? { width: 1280, height: 720 });
  await other.goto(address);
  await expect(other.locator(".message.answer").first()).toBeVisible();
  await page.getByRole("button", { name: "Pin shared-stroll beside the chat" }).click();
  await expect(pinnedOf(other, "shared-stroll")).toBeVisible();
  await pinnedOf(other, "shared-stroll").getByRole("button", { name: "Unpin shared-stroll" }).click();
  await expect(pinnedOf(page, "shared-stroll")).toHaveCount(0);
  await other.close();
});

test("Remove of a pinned page takes the pin away at once", async ({ page }) => {
  await logIn(page);
  await sketch(page, "removed-stroll");
  await page.getByRole("button", { name: "Pin removed-stroll beside the chat" }).click();
  const pinned = pinnedOf(page, "removed-stroll");
  await expect(pinned).toBeVisible();
  await page.locator(".message.answer").getByRole("button", { name: "Saved to files: removed-stroll" }).click();
  await page.getByRole("menuitem", { name: "Remove the saved page" }).click();
  await page
    .getByRole("dialog", { name: "Remove removed-stroll?" })
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  await expect(pinned).toHaveCount(0);
  await expect(page.locator(".message.answer .page-note")).toHaveText(
    "This page is gone. Eva deletes a page that nobody saved after 7 days.",
  );
});

test("a saved page that Eva does not show any more can still be removed from the chat", async ({ page }) => {
  await logIn(page);
  await sketch(page, "spoiled-stroll");
  const answer = page.locator(".message.answer").first();
  await saveHere(page, "spoiled-stroll");
  await expect(answer.getByRole("button", { name: "Saved to files: spoiled-stroll" })).toBeVisible();
  const composer = page.getByLabel("Message").first();
  await composer.fill("spoil the stroll spoiled-stroll");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").getByText("The stroll took a token.")).toBeVisible();
  await expect(answer.locator(".page-note")).toContainText("holds a secret");
  // The new message is at the top of the chat (#1585), so the person goes back up to the page. A page out of view does not load.
  await expect(page.locator(".send-morph")).toHaveCount(0);
  await page.locator(".branches").evaluate((view) => {
    view.scrollTop = 0;
  });
  await answer.getByRole("button", { name: "Remove the saved page" }).click();
  await page
    .getByRole("dialog", { name: "Remove spoiled-stroll?" })
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  await expect(answer.locator(".page-note")).toHaveText(
    "This page is gone. Eva deletes a page that nobody saved after 7 days.",
  );
});

test("a new page with the name of a saved page shows as new, and Save keeps the new one", async ({ page }) => {
  await logIn(page);
  await sketch(page, "twice-stroll");
  await saveHere(page, "twice-stroll");
  await expect(
    page.locator(".message.answer").getByRole("button", { name: "Saved to files: twice-stroll" }),
  ).toBeVisible();
  // Eva writes a new page with the same name in another chat: it is the newest version, and not saved yet.
  await sketch(page, "twice-stroll");
  const answer = page.locator(".message.answer").first();
  await expect(answer.getByRole("button", { name: "Save to files: twice-stroll" })).toBeVisible();
  await saveHere(page, "twice-stroll");
  await expect(answer.getByRole("button", { name: "Saved to files: twice-stroll" })).toBeVisible();
});

test("Save in a folder that the person picks, and Tell Eva puts the new place in the message box (#1379)", async ({
  page,
}, testInfo) => {
  // A page in a folder outlives its test, and the computer run and the phone run share one demo. So each run has its
  // own names: a second save of one name would start in the folder of the first.
  const placed = `placed-${testInfo.project.name}`;
  const next = `next-${testInfo.project.name}`;
  await logIn(page);
  await sketch(page, placed);
  const answer = page.locator(".message.answer").first();
  await answer.getByRole("button", { name: `Save to files: ${placed}` }).click();
  const chooser = page.getByRole("dialog", { name: `Save ${placed}` });
  await chooser.getByRole("button", { name: "Another folder" }).click();
  const picker = page.getByRole("dialog", { name: `A folder for ${placed}` });
  await picker.getByRole("button", { name: "Journal", exact: true }).click();
  await picker.getByRole("button", { name: "Pick Journal" }).click();
  await expect(chooser.getByRole("radio", { name: /Journal/ })).toBeChecked();
  await chooser.getByRole("button", { name: "Save here" }).click();
  await expect(chooser).toHaveCount(0);
  // The page is now a file of the person, so it shows as a note.
  const kept = answer.getByRole("link", { name: `In your notes: ${placed}` });
  await expect(kept).toHaveAttribute("href", `#/files/Journal/${placed}.html`);

  // The text goes after the typed text, and nothing is sent.
  const composer = page.getByLabel("Message").first();
  await composer.fill("one more thing");
  const toast = page.locator(".toast").filter({ hasText: "in Journal" });
  await expect(toast.getByRole("button", { name: "Show in Files" })).toBeVisible();
  await toast.getByRole("button", { name: "Tell Eva" }).click();
  await expect(composer).toHaveValue(`one more thing\n\n${tellEvaText(`Journal/${placed}.html`)}`);
  await expect(page.locator(".message.answer")).toHaveCount(1);

  // The old answer still shows the page after a reload.
  await page.reload();
  await expect(kept).toBeVisible();
  await expect(
    page.frameLocator(`.message.answer iframe[aria-label="Page: ${placed}"]`).locator('body[data-ready="true"]'),
  ).toBeVisible();

  // The chooser of the next page suggests the folder of the last save.
  await sketch(page, next);
  const save = page
    .locator(".message.answer")
    .first()
    .getByRole("button", { name: `Save to files: ${next}` });
  await save.click();
  const nextChooser = page.getByRole("dialog", { name: `Save ${next}` });
  await expect(nextChooser.getByRole("radio", { name: /Journal · Used before/ })).toBeVisible();
  await expect(nextChooser.getByRole("radio", { name: /Eva's pages/ })).toBeChecked();
  await nextChooser.getByRole("button", { name: "Cancel" }).click();
  await expect(save).toBeVisible();
});

test("Copy link warns on a temporary page, and Save first copies the link of the saved page (#1394)", async ({
  page,
  context,
}, testInfo) => {
  // A name for each project: the saved page outlives the test, and the next run then starts from a saved page.
  const name = `linked-${testInfo.project.name}`;
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn(page);
  await sketch(page, name);
  const answer = page.locator(".message.answer").first();
  const copyLink = answer.getByRole("button", { name: `Copy link: ${name}` });
  const clipboard = (): Promise<string> => page.evaluate(() => navigator.clipboard.readText());
  const origin = new URL(page.url()).origin;

  // A temporary page asks first, and the person can still take the temporary link.
  await copyLink.click();
  const question = page.getByRole("dialog", { name: `Copy the link of ${name}?` });
  await expect(question).toContainText("7 days");
  await question.getByRole("button", { name: "Copy temporary link" }).click();
  await expect(question).toHaveCount(0);
  await expect.poll(clipboard).toBe(`${origin}/vault/.eva/scratch/${name}.html`);

  // Save first opens the chooser, and the link then leads to the saved file.
  await copyLink.click();
  await question.getByRole("button", { name: "Save first" }).click();
  await page
    .getByRole("dialog", { name: `Save ${name}` })
    .getByRole("button", { name: "Save here" })
    .click();
  const link = `${origin}/vault/.eva/pages/${name}.html`;
  await expect.poll(clipboard).toBe(link);
  await expect(page.locator(".toast").filter({ hasText: "in .eva/pages. Link copied." })).toBeVisible();
  await expect(answer.getByRole("button", { name: `Saved to files: ${name}` })).toBeVisible();

  // A saved page copies its link at once, with no question.
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await copyLink.click();
  await expect(question).toHaveCount(0);
  await expect.poll(clipboard).toBe(link);

  // The link opens the page alone in a tab.
  const response = await page.request.get(link, { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  expect(await response.text()).toBe(demoChartPage);
});
