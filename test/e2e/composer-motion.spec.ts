import { expect, test } from "@playwright/test";
import { newChat } from "./support/chat.ts";
import { logIn } from "./support/login.ts";
import { clickNewChat } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a send turns the box into the new bubble, and reduced motion plays no morph (#943)", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  // The copy lives for half a second. A watcher on the page sees it even when a slow machine skips the polls.
  const watchMorphs = (): Promise<void> =>
    page.evaluate(() => {
      const seen = { count: 0 };
      Object.assign(window, { morphsSeen: seen });
      new MutationObserver((changes) => {
        for (const change of changes)
          for (const added of change.addedNodes)
            if (added instanceof HTMLElement && added.classList.contains("send-morph")) seen.count += 1;
      }).observe(document.body, { childList: true });
    });
  const morphsSeen = (): Promise<number> =>
    page.evaluate(() => (window as unknown as { morphsSeen: { count: number } }).morphsSeen.count);
  const box = page.getByRole("textbox", { name: "Message" });
  await watchMorphs();
  await box.fill("A morph to watch");
  await box.press("Control+Enter");
  await expect.poll(morphsSeen).toBe(1);
  // The copy leaves the bubble whole when it lands.
  await expect(page.locator(".send-morph")).toHaveCount(0);
  const bubble = page.locator(".message.user").first();
  await expect(bubble).toContainText("A morph to watch");
  await expect(bubble).toHaveCSS("opacity", "1");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await watchMorphs();
  await box.fill("A calm second message");
  await box.press("Control+Enter");
  await expect(page.locator(".message.user").last()).toContainText("A calm second message");
  // Past the time of a whole morph, none has come.
  await page.waitForTimeout(800);
  expect(await morphsSeen()).toBe(0);
});

test("the first message of a new chat slides its panel in, and its stored turn does not fade in again (#1053)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  // The classes of the panel when it comes, and of each bubble the stored turn draws. A watcher sees each one, even
  // when a slow machine skips the polls.
  await page.evaluate(() => {
    const seen = { panel: [] as string[], bubbles: [] as string[], answers: [] as string[] };
    Object.assign(window, { sendSeen: seen });
    new MutationObserver((changes) => {
      for (const change of changes)
        for (const added of change.addedNodes) {
          if (!(added instanceof HTMLElement)) continue;
          const panel = added.matches(".chat-panel-frame") ? added : added.querySelector(".chat-panel-frame");
          if (panel !== null) seen.panel.push(panel.className);
          // Only a stored turn gives its bubble a turn key. Each answer counts: the running one comes first.
          for (const [list, stored] of [
            [seen.bubbles, ".msg.me[data-turn] .message.user"],
            [seen.answers, ".message.answer"],
          ] as const)
            for (const message of [added, ...added.querySelectorAll(stored)])
              if (message.matches(stored)) list.push(message.className);
        }
    }).observe(document.body, { childList: true, subtree: true });
  });
  interface Seen {
    panel: string[];
    bubbles: string[];
    answers: string[];
  }
  const seen = (): Promise<Seen> => page.evaluate(() => (window as unknown as { sendSeen: Seen }).sendSeen);
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("A first message");
  await box.press("Control+Enter");
  await expect(page.locator(".message.user").first()).toContainText("A first message");
  // A phone has no panel column: its header opens the details in a sheet.
  if (test.info().project.name !== "phone") {
    await expect.poll(async () => (await seen()).panel.length).toBeGreaterThan(0);
    expect((await seen()).panel[0]).toContain("opening");
    await expect(page.locator(".chat-panel-frame")).toHaveClass(/\bopen\b/);
  }
  await expect.poll(async () => (await seen()).bubbles.length).toBeGreaterThan(0);
  for (const name of (await seen()).bubbles) expect(name).toContain("settled");
  // The running answer showed first, so its stored copy takes its place with no fade.
  await expect(page.locator(".message.answer").first()).toContainText("Echo");
  await expect(page.locator(".message.answer .answer-actions").first()).toBeVisible();
  const answers = (await seen()).answers;
  expect(answers.length).toBeGreaterThan(1);
  expect(answers.at(-1)).toContain("settled");
});

test("an answer bubble grows to each new size, and an opened chat or reduced motion plays no morph (#1331)", async ({
  page,
}) => {
  // A watcher sees each size morph of an answer bubble, even when a slow machine skips the polls.
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { morphsSeen: seen });
    const animate = Object.getOwnPropertyDescriptor(Element.prototype, "animate")?.value as Element["animate"];
    Element.prototype.animate = function (this: Element, frames, options) {
      if (this.matches(".message.answer") && Array.isArray(frames) && "height" in (frames[0] ?? {}))
        seen.push(this.className);
      return animate.call(this, frames, options);
    };
  });
  const seen = (): Promise<string[]> => page.evaluate(() => (window as unknown as { morphsSeen: string[] }).morphsSeen);
  await logIn(page);
  await newChat(page);
  const composer = page.getByLabel("Message").first();
  const ended = page.locator(".msg", { hasText: "More words to end it." });
  await composer.fill("stream it");
  await composer.press("Control+Enter");
  // The running answer grows when its first words come.
  await expect(page.locator(".msg:has(.working)")).toContainText("Streaming the words of this answer");
  await expect.poll(async () => (await seen()).some((name) => name.includes("live"))).toBe(true);
  await page
    .getByRole("region", { name: "Eva asks for permission" })
    .getByRole("button", { name: "Allow once" })
    .click();
  // The stored answer grows from the size of the running one, as its actions come in.
  await expect(ended.locator(".answer-actions")).toHaveCount(1);
  await expect.poll(async () => (await seen()).some((name) => name.includes("settled"))).toBe(true);
  // A chat that opens shows its bubbles at once.
  await page.reload();
  await expect(ended.locator(".answer-actions")).toHaveCount(1);
  expect(await seen()).toEqual([]);
  // With reduced motion, a new answer changes its size at once.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await composer.fill("stream it");
  await composer.press("Control+Enter");
  await expect(page.locator(".msg:has(.working)")).toContainText("Streaming the words of this answer");
  await page
    .getByRole("region", { name: "Eva asks for permission" })
    .getByRole("button", { name: "Allow once" })
    .click();
  await expect(ended.locator(".answer-actions")).toHaveCount(2);
  expect(await seen()).toEqual([]);
});

test("a send glides the chat down to the new bubble, and the bubble lands above the box", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await logIn(page);
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  const tall = Array.from({ length: 12 }, (_, line) => `Glide row ${String(line + 1)}`).join("\n");
  // Two tall messages make the chat taller than the screen, so a send must scroll.
  for (const text of [tall, tall]) {
    await box.fill(text);
    await box.press("Control+Enter");
    await expect(page.locator(".message.user").last()).toContainText("Glide row 12");
    await page.waitForTimeout(800);
  }
  await page.evaluate(() => {
    const scroller = document.querySelector(".branches");
    if (scroller === null) throw new Error("no chat");
    const frames: { top: number; end: number }[] = [];
    Object.assign(window, { glideFrames: frames });
    const sample = (): void => {
      frames.push({ top: scroller.scrollTop, end: scroller.scrollHeight - scroller.clientHeight });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await box.fill(tall);
  await box.press("Control+Enter");
  await page.waitForTimeout(900);
  const frames = await page.evaluate(
    () => (window as unknown as { glideFrames: { top: number; end: number }[] }).glideFrames,
  );
  // The chat moves over many frames, and never back up.
  expect(new Set(frames.map((frame) => frame.top)).size).toBeGreaterThan(4);
  // The answer under the bubble can shrink to its stored size while the glide runs (#1441). Then the end of the chat
  // comes up, and the browser pulls the scroll up with it. Only a scroll above that end is a move back up.
  for (let index = 1; index < frames.length; index += 1) {
    const before = frames[index - 1]?.top ?? 0;
    const now = frames[index] ?? { top: 0, end: 0 };
    expect(now.top).toBeGreaterThanOrEqual(Math.min(before, now.end) - 1);
  }
  const bubble = await page.locator(".message.user").last().boundingBox();
  const composer = await page.locator(".composer-box").boundingBox();
  expect((bubble?.y ?? 0) + (bubble?.height ?? 0)).toBeLessThanOrEqual((composer?.y ?? 0) + 1);
});
