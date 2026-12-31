import { expect, test, type Page } from "@playwright/test";
import { newChat, waitUntilNoChatWorks } from "./support/chat.ts";
import { logIn } from "./support/login.ts";

/** A sent message goes to the top of the chat, and the answer grows below it with no scroll (#1585). */

const topOfView = 30;

/** The place of the newest message of the person, from the top of the chat view, and the scroll of the view. */
function places(page: Page): Promise<{ message: number; scroll: number; room: number; gliding: boolean }> {
  return page.evaluate(() => {
    const view = document.querySelector(".branches");
    const message = [...document.querySelectorAll(".msg.me")].at(-1);
    if (view === null || message === undefined) throw new Error("no message");
    return {
      message: message.getBoundingClientRect().top - view.getBoundingClientRect().top,
      scroll: view.scrollTop,
      room: view.scrollHeight - view.clientHeight - view.scrollTop,
      gliding: document.querySelector(".send-morph") !== null,
    };
  });
}

async function send(page: Page, text: string): Promise<void> {
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill(text);
  await box.press("Control+Enter");
  await expect(page.locator(".message.user").last()).toContainText(text);
}

async function expectAtTop(page: Page): Promise<void> {
  await expect.poll(async () => (await places(page)).gliding).toBe(false);
  await expect.poll(async () => Math.abs((await places(page)).message)).toBeLessThan(topOfView);
}

/** A chat with one answer above, so the next message must move to reach the top. */
async function chatWithAnswer(page: Page): Promise<void> {
  await logIn(page);
  await newChat(page);
  await send(page, "tour of marks for the trip");
  await expect(page.locator(".message.answer .answer-actions")).toHaveCount(1);
}

test("a sent message goes to the top, and its short answer leaves free room below", async ({ page }) => {
  await chatWithAnswer(page);
  await send(page, "a short second note");
  await expectAtTop(page);
  await expect(page.locator(".message.answer .answer-actions")).toHaveCount(2);
  await expectAtTop(page);
  const answer = await page.locator(".message.answer").last().boundingBox();
  const message = await page.locator(".message.user").last().boundingBox();
  const composer = await page.locator(".composer").boundingBox();
  if (answer === null || message === null || composer === null) throw new Error("The chat must show.");
  const below = answer.y - (message.y + message.height);
  expect(below).toBeGreaterThan(0);
  expect(below).toBeLessThan(40);
  expect(composer.y - (answer.y + answer.height)).toBeGreaterThan(60);
  // Another height of the view, such as with the keyboard of a phone, keeps the message there.
  const size = page.viewportSize() ?? { width: 1280, height: 720 };
  await page.setViewportSize({ width: size.width, height: size.height - 200 });
  await expectAtTop(page);
  await page.setViewportSize(size);
  await expectAtTop(page);
});

test("an answer longer than the screen does not move the chat, until the person goes to its end", async ({ page }) => {
  await chatWithAnswer(page);
  await send(page, "tell me a saga");
  await expectAtTop(page);
  const { scroll } = await places(page);
  // A scroll with no wheel and no finger, such as to a button that takes the focus, also stays while the answer grows.
  await page.locator(".branches").evaluate((view) => {
    view.scrollTop -= 60;
  });
  await page.waitForTimeout(300);
  expect((await places(page)).scroll).toBe(scroll - 60);
  await page.locator(".branches").evaluate((view) => {
    view.scrollTop += 60;
  });
  await expect.poll(async () => (await places(page)).room).toBeGreaterThan(200);
  expect((await places(page)).scroll).toBe(scroll);
  await expect(page.locator(".message.answer .answer-actions")).toHaveCount(2);
  await page.waitForTimeout(400);
  expect((await places(page)).scroll).toBe(scroll);

  // The person goes to the end while the next long answer grows, so the chat follows it again.
  await send(page, "now tell me a saga again");
  await expectAtTop(page);
  await expect.poll(async () => (await places(page)).room).toBeGreaterThan(100);
  await page.locator(".branches").hover({ position: { x: 100, y: 100 } });
  await page.mouse.wheel(0, 10_000);
  await expect(page.locator(".message.answer .answer-actions")).toHaveCount(3);
  await expect.poll(async () => (await places(page)).room).toBeLessThanOrEqual(1);
});

test("a request for permission below the screen comes into view", async ({ page }) => {
  await chatWithAnswer(page);
  await send(page, "tell me a saga and ask first");
  await expectAtTop(page);
  const allow = page
    .getByRole("region", { name: "Eva asks for permission" })
    .getByRole("button", { name: "Allow once" });
  await expect(allow).toBeInViewport({ ratio: 1 });
  await allow.click();
  await expect(page.locator(".message.answer .answer-actions")).toHaveCount(2);
});

test("a message sent during a turn goes to the top and stays there when its own answer comes", async ({ page }) => {
  await chatWithAnswer(page);
  await send(page, "tell me a saga while I write");
  await expectAtTop(page);
  await send(page, "a note that waits");
  await expectAtTop(page);
  await expect(page.locator(".message.answer .answer-actions")).toHaveCount(3);
  await expectAtTop(page);
  await waitUntilNoChatWorks(page);
});

test("with reduced motion, the message is at the top at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await chatWithAnswer(page);
  await page.evaluate(() => {
    const view = document.querySelector(".branches");
    const seen = new Set<number>();
    Object.assign(window, { scrollsSeen: seen });
    const sample = (): void => {
      seen.add(Math.round(view?.scrollTop ?? 0));
      requestAnimationFrame(sample);
    };
    sample();
  });
  await send(page, "a calm second note");
  await expectAtTop(page);
  const count = await page.evaluate(() => (window as unknown as { scrollsSeen: Set<number> }).scrollsSeen.size);
  expect(count).toBeLessThanOrEqual(2);
});
