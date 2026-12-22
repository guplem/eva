import { expect, test } from "@playwright/test";
import { newChat } from "./support/chat.ts";
import { rightClickInView } from "./support/layout.ts";
import { logIn } from "./support/login.ts";
import { clickNewChat } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("an answer that suggests replies shows them as chips, and Tab puts the first in the box (#1166)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("make a weekend plan");
  await composer.press("Control+Enter");
  const answer = page.locator(".message.answer").first();
  await expect(answer).toContainText("Shall I add them to the calendar?");
  await expect(answer).not.toContainText("[[");
  const chips = page.getByRole("group", { name: "Suggested replies" });
  await expect(chips.getByRole("button")).toHaveText(["Yes, add themTab", "Only the first one", "Maybe later"]);
  // The box keeps its usual placeholder: the replies stand above it.
  await expect(composer).toHaveAttribute("placeholder", "Message Eva");
  await expect(composer).toHaveAccessibleDescription("Suggested reply: Yes, add them. Press Tab to put it in the box.");
  await expect(page.getByRole("button", { name: /voice note/ }).first()).toBeVisible();
  // On a computer, the first chip holds the key that puts it in the box.
  await expect(chips.getByRole("button", { name: "Yes, add them", exact: true }).locator("kbd")).toBeVisible();
  await expect(chips.getByRole("button", { name: "Maybe later" }).locator("kbd")).toHaveCount(0);
  const row = await chips.boundingBox();
  const box = await page.locator(".composer-box").first().boundingBox();
  expect((row?.y ?? 0) + (row?.height ?? 0)).toBeLessThanOrEqual(box?.y ?? 0);

  // A typed character hides the chips, and Tab then leaves the box as before.
  await composer.fill("x");
  await expect(chips).toBeHidden();
  // A space counts as a typed character too, so Tab keeps it and sends nothing.
  await composer.fill(" ");
  await expect(chips).toBeHidden();
  await composer.press("Tab");
  await expect(page.locator(".message.user")).toHaveCount(1);
  await expect(composer).toHaveValue(" ");
  await composer.fill("");
  await expect(chips).toBeVisible();

  await composer.focus();
  await composer.press("Tab");
  // The reply waits in the box, so the person can polish it. The cursor is at its end.
  await expect(composer).toHaveValue("Yes, add them");
  await expect(composer).toBeFocused();
  await expect(chips).toBeHidden();
  await expect(page.locator(".message.user")).toHaveCount(1);
  await composer.press("End");
  await page.keyboard.type(", please");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.user").last()).toHaveText("YouYes, add them, please");
  await expect(page.locator(".message.answer").last()).toContainText("Echo");
  // The newer answer suggests nothing, so the old replies are gone.
  await expect(chips).toBeHidden();
});

test("a click on a suggested reply puts it in the box (#1166)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("one more weekend plan");
  await composer.press("Control+Enter");
  await page.getByRole("group", { name: "Suggested replies" }).getByRole("button", { name: "Maybe later" }).click();
  await expect(composer).toHaveValue("Maybe later");
  await expect(composer).toBeFocused();
  await expect(page.locator(".message.user")).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Suggested replies" })).toBeHidden();
});

test("the menu of a suggested reply sends it at once, or puts it in the box (#1360)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("a calm weekend plan");
  await composer.press("Control+Enter");
  const chips = page.getByRole("group", { name: "Suggested replies" });
  await rightClickInView(chips.getByRole("button", { name: "Maybe later" }));
  const menu = page.getByRole("menu", { name: "Actions for the suggested reply" });
  await expect(menu.getByRole("menuitem")).toHaveText(["Send", "Put in the box"]);
  await menu.getByRole("menuitem", { name: "Put in the box" }).click();
  await expect(composer).toHaveValue("Maybe later");
  await expect(page.locator(".message.user")).toHaveCount(1);

  await composer.fill("");
  await rightClickInView(chips.getByRole("button", { name: "Only the first one" }));
  await menu.getByRole("menuitem", { name: "Send" }).click();
  await expect(page.locator(".message.user").last()).toHaveText("YouOnly the first one");
  await expect(composer).toHaveValue("");
});

test("kept suggested replies stay while the person types, and a tap replaces the text (#1191)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/settings/personalize/suggested-replies");
  const choices = page
    .getByRole("region", { name: "Suggested replies", exact: true })
    .getByRole("group", { name: "While you type" });
  await expect(choices.getByRole("button", { name: "Hide when you type" })).toHaveAttribute("aria-pressed", "true");
  await choices.getByRole("button", { name: "Keep while you type" }).click();
  await expect(page.getByText("A tap on a reply replaces your text.", { exact: false })).toBeVisible();
  await newChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("a kept weekend plan");
  await composer.press("Control+Enter");
  const chips = page.getByRole("group", { name: "Suggested replies" });
  await expect(chips.getByRole("button")).toHaveCount(3);
  await composer.fill("Not sure");
  await expect(chips).toBeVisible();
  // Tab only takes a reply in the empty box, so it never drops the typed text.
  await expect(chips.locator("kbd")).toHaveCount(0);
  await composer.press("Tab");
  await expect(composer).not.toBeFocused();
  await expect(composer).toHaveValue("Not sure");
  await chips.getByRole("button", { name: "Maybe later" }).click();
  await expect(composer).toHaveValue("Maybe later");
  // A second tap keeps the typed text for Undo.
  await chips.getByRole("button", { name: "Only the first one" }).click();
  await expect(composer).toHaveValue("Only the first one");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(composer).toHaveValue("Not sure");
  // A reply sent from its menu leaves the typed draft in the box (#1360).
  await rightClickInView(chips.getByRole("button", { name: "Maybe later" }));
  await page
    .getByRole("menu", { name: "Actions for the suggested reply" })
    .getByRole("menuitem", { name: "Send" })
    .click();
  await expect(page.locator(".message.user").last()).toHaveText("YouMaybe later");
  await expect(composer).toHaveValue("Not sure");
});

test("a long suggested reply shows whole in its chip, never cut (#1127)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("my garden question");
  await composer.press("Control+Enter");
  const longest = "Water the roses, the tomatoes and the basil before lunch, ok";
  const chip = page.getByRole("group", { name: "Suggested replies" }).getByRole("button", { name: longest });
  await expect(chip).toBeVisible();
  const cut = (element: Element): boolean =>
    element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1;
  expect(await chip.locator("span").first().evaluate(cut)).toBe(false);
});

test("the row of suggested replies fades only an edge with more chips past it (#1172)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("my garden question");
  await composer.press("Control+Enter");
  const row = page.getByRole("group", { name: "Suggested replies" });
  await expect(row.getByRole("button").first()).toBeVisible();
  // A row as narrow as a phone, so the chips do not fit on every screen of the test.
  await row.evaluate((element) => {
    element.style.maxWidth = "240px";
  });
  // Headless Chromium draws no scroll bar, so test/unit/frontends/web/scrollbars.test.ts checks that the row hides it.
  const state = (): Promise<{ readonly start: number; readonly end: number }> =>
    row.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        start: parseFloat(style.getPropertyValue("--replies-fade-start")),
        end: parseFloat(style.getPropertyValue("--replies-fade-end")),
      };
    });
  await expect.poll(async () => (await state()).end).toBeGreaterThan(0);
  expect((await state()).start).toBe(0);
  await row.evaluate((element) => {
    element.scrollLeft = element.scrollWidth;
  });
  await expect.poll(async () => (await state()).start).toBeGreaterThan(0);
  expect((await state()).end).toBe(0);
});

test("the composer veils the chat behind its suggested replies, and the fade sits above it (#1234, #1349)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("my garden question");
  await composer.press("Control+Enter");
  await expect(page.getByRole("group", { name: "Suggested replies" }).getByRole("button").first()).toBeVisible();
  const looks = await page
    .locator(".composer")
    .first()
    .evaluate((element) => {
      const own = getComputedStyle(element);
      const fade = getComputedStyle(element, "::before");
      return {
        image: own.backgroundImage,
        colour: own.backgroundColor,
        band: own.borderImageSource,
        fadeImage: fade.borderImageSource,
        fadeBottom: parseFloat(fade.bottom),
        fadeTaps: fade.pointerEvents,
        height: element.getBoundingClientRect().height,
      };
    });
  // A border image paints the band past the box. A background of its own would show at the edges of the box again.
  expect(looks.image).toBe("none");
  expect(looks.colour).toMatch(/rgba\(.*, 0\)|transparent/);
  expect(looks.band).toContain("linear-gradient");
  expect(looks.fadeImage).toContain("linear-gradient");
  // The fade ends at the top edge of the composer, and a tap passes through it to the message.
  expect(looks.fadeBottom).toBeCloseTo(looks.height, 0);
  expect(looks.fadeTaps).toBe("none");
});

test("a suggested reply that the keyboard picks puts the focus back in the message box (#1166)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("a weekend plan by keyboard");
  await composer.press("Control+Enter");
  const chip = page
    .getByRole("group", { name: "Suggested replies" })
    .getByRole("button", { name: "Only the first one" });
  await chip.focus();
  await page.keyboard.press("Enter");
  await expect(composer).toHaveValue("Only the first one");
  await expect(composer).toBeFocused();
  await expect(page.locator(".message.user")).toHaveCount(1);
});
