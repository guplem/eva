import { expect, test, type Locator, type Page } from "@playwright/test";
import { isOnTop } from "./support/layout.ts";
import { logIn } from "./support/login.ts";

/**
 * The pretty raw view of the chat (#1393): the message box colours Markdown while the person types, and each
 * message can show its Markdown source in colour.
 */

async function newChat(page: Page): Promise<void> {
  const created = await page.request.post("/api/sessions", { data: { mode: "assistant" } });
  const { id } = (await created.json()) as { id: string };
  await page.goto(`/#/chat/${id}`);
  await expect(page).toHaveURL(new RegExp(`#/chats/${id}$`));
}

function messageBox(page: Page): Locator {
  return page.getByRole("textbox", { name: "Message" });
}

/** The coloured layer under the message box. */
function boxLayer(page: Page): Locator {
  return page.locator(".composer .raw-editor-layer");
}

test("an answer shows its Markdown source in colour, and its formatted text again", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn(page);
  await newChat(page);
  await messageBox(page).fill("show me the tour of marks");
  await messageBox(page).press("Control+Enter");
  const answer = page.locator(".message.answer").filter({ hasText: "Trip plan" }).first();
  const toggle = answer.getByRole("button", { name: "Raw text" });
  // Formatted is the default.
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(answer.locator(".answer-body h2")).toHaveText("Trip plan");
  await expect(answer.locator("pre.raw-text")).toHaveCount(0);

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  const raw = answer.locator("pre.raw-text");
  await expect(raw).toBeVisible();
  await expect(answer.locator(".answer-body").first()).toBeHidden();
  await expect(raw).toContainText("## Trip plan");
  await expect(raw.locator(".raw-heading")).toContainText("Trip plan");
  await expect(raw.locator(".raw-strong").first()).toContainText("bold");
  await expect(raw.locator(".raw-fence").first()).toContainText("```ts");
  // A bubble has no cursor, so the address of a link stays whole.
  await expect(raw).toContainText("a-very-long-address-that-must-break-on-a-phone.html");
  await expect(raw.getByRole("button", { name: "Show the address" })).toHaveCount(0);
  // Copy gives the same source in both modes.
  await answer.getByRole("button", { name: "Copy", exact: true }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("A **bold** step, an *easy* walk");

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(raw).toHaveCount(0);
  await expect(answer.locator(".answer-body h2")).toBeVisible();
});

test("a sent message shows its source in colour", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  await messageBox(page).fill("A **loud** word and `a snippet` to echo");
  await messageBox(page).press("Control+Enter");
  const sent = page.locator(".msg.me").filter({ hasText: "loud" }).first();
  await expect(sent).toBeVisible();
  const toggle = sent.getByRole("button", { name: "Raw text" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(sent.locator("pre.raw-text")).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  const raw = sent.locator(".message.user pre.raw-text");
  await expect(raw.locator(".raw-strong")).toContainText("loud");
  await expect(raw.locator(".raw-code-span")).toContainText("a snippet");
  await toggle.click();
  await expect(raw).toHaveCount(0);
  await expect(sent.locator(".message.user")).toContainText("A **loud** word");
});

test("the message box colours Markdown while the person types, and keeps the plain text", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = messageBox(page);
  const draft = "# Plan\nA **bold** step and `code`\n> a thought\n```sh\nls\n```";
  await box.fill(draft);
  await expect(box).toHaveValue(draft);
  const layer = boxLayer(page);
  await expect(layer.locator(".raw-heading")).toContainText("Plan");
  await expect(layer.locator(".raw-strong")).toContainText("bold");
  await expect(layer.locator(".raw-code-span")).toContainText("code");
  await expect(layer.locator(".raw-quote")).toContainText("a thought");
  await expect(layer.locator(".raw-fence")).toHaveCount(2);
  // The textarea draws no text of its own: the layer shows it.
  const fill = await box.evaluate((element) => getComputedStyle(element).webkitTextFillColor);
  expect(fill).toBe("rgba(0, 0, 0, 0)");
  await box.fill("");
});

test("the layer of the message box keeps the size and the scroll of the text", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = messageBox(page);
  const layer = boxLayer(page);
  const sameBox = async (): Promise<void> => {
    await expect
      .poll(async () => {
        const [area, over] = await Promise.all([box.boundingBox(), layer.boundingBox()]);
        if (area === null || over === null) return "missing";
        return [area.x - over.x, area.y - over.y, area.width - over.width, area.height - over.height]
          .map((gap) => Math.round(Math.abs(gap)))
          .join(" ");
      })
      .toBe("0 0 0 0");
  };
  await box.fill("one line");
  await sameBox();
  const lines = Array.from({ length: 40 }, (_, index) => `Line ${String(index + 1)} with **bold** words`).join("\n");
  await box.fill(lines);
  await sameBox();
  // The box has a max height, so its text scrolls, and the layer scrolls with it.
  await box.press("Control+End");
  await expect.poll(() => box.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect
    .poll(() =>
      box.evaluate((element) => {
        const over = element.parentElement?.querySelector(".raw-editor-layer");
        return over === null || over === undefined ? -1 : over.scrollTop - element.scrollTop;
      }),
    )
    .toBe(0);
  await page.getByRole("button", { name: "Open the large editor" }).click();
  await sameBox();
  await box.fill("");
});

test("the menus of the message box show over its coloured text", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = messageBox(page);
  // Many lines, so the coloured layer lies under the place of each menu.
  const lines = Array.from({ length: 12 }, (_, index) => `**Line** ${String(index + 1)} of the draft`).join("\n");
  await box.fill(`${lines}\n`);
  await box.pressSequentially("@exam");
  const mentions = page.getByRole("listbox", { name: "Mention a project or a file" });
  const option = mentions.getByRole("option", { name: /Example app/ });
  await expect(option).toBeVisible();
  expect(await isOnTop(option)).toBe(true);
  await box.press("Escape");

  // The plus button on a phone, or the chip of the engine on a computer.
  await page.locator(".composer .chip-picker > button").first().click();
  const menu = page.locator(".composer .chip-menu");
  await expect(menu).toBeVisible();
  const buttons = menu.getByRole("button");
  await expect(buttons.first()).toBeVisible();
  for (const button of await buttons.all()) {
    if (await button.isVisible()) expect(await isOnTop(button)).toBe(true);
  }
  await page.keyboard.press("Escape");
  await box.fill("");
});

test("a tap on Raw text while the chat still glides to a sent message keeps the switch at its place", async ({
  page,
}) => {
  await logIn(page);
  await newChat(page);
  const box = messageBox(page);
  for (const [index, words] of [
    "a first warm-up note",
    "a second warm-up note",
    "show me the tour of marks",
  ].entries()) {
    // A slow glide, so the answer is there and its switch takes a tap before the glide ends.
    if (index === 2) await page.addStyleTag({ content: ".branches { --dur-morph: 3000ms; }" });
    await box.fill(words);
    await box.press("Control+Enter");
    await expect(page.locator(".message.answer .answer-actions")).toHaveCount(index + 1);
  }
  const toggle = page
    .locator(".message.answer")
    .filter({ hasText: "Trip plan" })
    .first()
    .getByRole("button", { name: "Raw text" });
  // The answer grows to its size first, and that moves the switch too.
  await expect
    .poll(() =>
      page.evaluate(() => [...document.querySelectorAll(".message")].flatMap((m) => m.getAnimations()).length),
    )
    .toBe(0);
  const places = await toggle.evaluate(async (element: HTMLElement) => {
    const top = (): number => element.getBoundingClientRect().top;
    const before = top();
    element.click();
    const after: number[] = [];
    // Past the end of the glide.
    for (const end = performance.now() + 3_200; performance.now() < end;) {
      await new Promise((done) => requestAnimationFrame(done));
      after.push(top());
    }
    return { before, furthest: Math.max(...after.map((place) => Math.abs(place - before))) };
  });
  expect(places.furthest).toBeLessThan(1.5);
});

test("the Raw text switch stays at its place on the screen, also when the chat is scrolled up", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = messageBox(page);
  // The chat must be longer than its view, or no scroll can keep a place. A short chat grows down from its top.
  for (const [index, words] of [
    "a first warm-up note",
    "a second warm-up note",
    "show me the tour of marks",
  ].entries()) {
    await box.fill(words);
    await box.press("Control+Enter");
    await expect(page.locator(".message.answer .answer-actions")).toHaveCount(index + 1);
  }
  const answer = page.locator(".message.answer").filter({ hasText: "Trip plan" }).first();
  const toggle = answer.getByRole("button", { name: "Raw text" });
  await expect(toggle).toBeVisible();
  // The browser has each face of the raw view before the tap. A face that comes after the raw view shows gives its text
  // new line breaks: a second change of the size of the bubble, which morphs and moves the switch.
  await expect
    .poll(() =>
      page.evaluate(() =>
        ["400", "600", "italic 500", "italic 600"].filter(
          (face) => !document.fonts.check(`${face} 1em "IBM Plex Mono"`),
        ),
      ),
    )
    .toEqual([]);
  expect(await page.locator(".branches").evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  const placeOf = async (): Promise<number> => (await toggle.boundingBox())?.y ?? -1;
  const keepsPlace = async (): Promise<void> => {
    // A new answer grows to its size first, and the chat follows it.
    await expect
      .poll(() =>
        page.evaluate(() => [...document.querySelectorAll(".message")].flatMap((m) => m.getAnimations()).length),
      )
      .toBe(0);
    await page.waitForTimeout(100);
    const before = await placeOf();
    // A click of Playwright would first scroll the switch clear of the message box, which moves it too.
    await toggle.evaluate((element: HTMLElement) => element.click());
    // The switch moves in no frame after the tap, also not at the end of a morph. A scroll moves by whole pixels.
    for (let frame = 0; frame < 3; frame += 1) {
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)));
      expect(Math.abs((await placeOf()) - before)).toBeLessThan(1.5);
    }
    await page.waitForTimeout(400);
    expect(Math.abs((await placeOf()) - before)).toBeLessThan(1.5);
    // A chat that follows its end snaps to it at the next change of its size. The scroll that keeps the place must not
    // start the follow of a chat that is near its end, or that snap moves the switch. The view itself is 1 px shorter.
    const size = page.viewportSize() ?? { width: 1280, height: 720 };
    await page.setViewportSize({ width: size.width, height: size.height - 1 });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    expect(Math.abs((await placeOf()) - before)).toBeLessThan(3);
    await page.setViewportSize(size);
  };
  const atEnd = (): Promise<void> =>
    expect
      .poll(() =>
        page.locator(".branches").evaluate((view) => Math.abs(view.scrollHeight - view.scrollTop - view.clientHeight)),
      )
      .toBeLessThanOrEqual(1);
  // The newest answer, with the chat at its end. The glide of the send gets there first.
  await atEnd();
  await keepsPlace();
  await keepsPlace();
  // An earlier answer, with the chat scrolled up a little: near its end, but the person reads up.
  await box.fill("a later plain note");
  await box.press("Control+Enter");
  await expect(page.locator(".message.answer .answer-actions")).toHaveCount(4);
  await atEnd();
  await page.locator(".branches").evaluate((view) => {
    view.scrollTop -= 40;
  });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await keepsPlace();
  await keepsPlace();
});

test("an @ mention and a send still work in the coloured message box", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = messageBox(page);
  const search = page.getByRole("listbox", { name: "Mention a project or a file" });
  await box.pressSequentially("Plan **soon** @exam");
  await expect(search.getByRole("option", { name: /Example app/ })).toBeVisible();
  await box.press("Enter");
  await expect(box).toHaveValue("Plan **soon** @project:2025-03-02-1015-example-app ");
  await expect(boxLayer(page)).toContainText("@project:2025-03-02-1015-example-app");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator(".message.user").last()).toContainText("Plan **soon**");
  await expect(box).toHaveValue("");
  await expect(boxLayer(page)).toHaveText(" ");
});
