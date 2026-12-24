import { expect, test } from "@playwright/test";
import { newChat } from "./support/chat.ts";
import { showNoWidgets } from "./support/home.ts";
import { logIn } from "./support/login.ts";
import { clickNewChat } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } });
  test.beforeEach(({ page: _page }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "One run is enough.");
  });

  test("Enter starts a new line, and the Send button sends", async ({ page }) => {
    await logIn(page);
    await newChat(page);
    expect(await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches)).toBe(true);
    const composer = page.getByLabel("Message").first();
    await composer.fill("first line");
    await composer.press("Enter");
    await composer.pressSequentially("second line");
    await expect(composer).toHaveValue("first line\nsecond line");
    await expect(page.locator(".message.user")).toHaveCount(0);
    await page.getByRole("button", { name: "Send" }).first().click();
    await expect(page.locator(".message.answer").first()).toContainText("second line");
  });

  test("a box that the person made low keeps one height while the text passes its limit (#1538)", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("eva.composer-height", "0.12"));
    await page.setViewportSize({ width: 375, height: 450 });
    await logIn(page);
    await clickNewChat(page);
    const box = page.getByRole("textbox", { name: "Message" });
    for (const rows of [2, 3, 4]) {
      await box.fill(Array.from({ length: rows }, (_, row) => `Row ${String(row + 1)}`).join("\n"));
      const heights = await box.evaluate(async (element) => {
        const seen: number[] = [];
        for (let frame = 0; frame < 12; frame += 1) {
          await new Promise((next) => requestAnimationFrame(next));
          seen.push(element.getBoundingClientRect().height);
        }
        // The first frames can still show the box before the new text.
        return seen.slice(4);
      });
      expect(new Set(heights).size, `${String(rows)} rows: ${heights.join(", ")}`).toBe(1);
    }
    // The text does not fit now, so the large editor's button shows above Send, and the two do not overlap.
    const expand = await page.getByRole("button", { name: "Open the large editor" }).boundingBox();
    const send = await page.getByRole("button", { name: "Send", exact: true }).boundingBox();
    expect((expand?.y ?? 0) + (expand?.height ?? Infinity)).toBeLessThanOrEqual(send?.y ?? 0);
    // Every device shares the unsent text of a new chat.
    await box.fill("");
  });

  test("a box hides the browser's scrollbar and shows the pearl pill only while it scrolls (#1307)", async ({
    page,
  }) => {
    await logIn(page);
    // A box of known size, so the test does not depend on how much demo content a page holds.
    const gutter = await page.evaluate(() => {
      const box = document.createElement("div");
      box.id = "scroll-test";
      box.style.cssText = "position: fixed; left: 20px; top: 100px; width: 200px; height: 300px; overflow: auto;";
      box.innerHTML = '<div style="height: 1200px"></div>';
      document.body.append(box);
      return box.offsetWidth - box.clientWidth;
    });
    expect(gutter).toBe(0);
    const pill = page.locator(".scroll-pill");
    // A scroll that the app makes, such as a chat that follows a new answer, shows no pill.
    await page.locator("#scroll-test").evaluate((box) => {
      box.scrollTop = 100;
    });
    await page.waitForTimeout(300);
    expect(await pill.count()).toBe(0);
    await page.mouse.move(100, 250);
    await page.mouse.wheel(0, 350);
    await expect(pill).toHaveCSS("opacity", "1");
    const place = await pill.boundingBox();
    // Inside the right edge of the box, and clear of its ends.
    expect(place?.x).toBe(210);
    expect(place?.width).toBe(6);
    expect(place?.y ?? 0).toBeGreaterThan(116);
    expect((place?.y ?? 0) + (place?.height ?? 0)).toBeLessThan(384);
    await expect(pill).toHaveCSS("opacity", "0");
  });

  test("a tap on a suggested reply puts it in the box, and the keyboard stays up (#1166)", async ({ page }) => {
    await logIn(page);
    await newChat(page);
    const composer = page.getByLabel("Message").first();
    await composer.fill("a weekend plan, please");
    await page.getByRole("button", { name: "Send" }).first().click();
    const chip = page.getByRole("group", { name: "Suggested replies" }).getByRole("button", { name: "Yes, add them" });
    // A finger has no Tab key, so no chip shows one.
    await expect(chip.locator("kbd")).toBeHidden();
    // A finger needs a tall target, also on a screen wider than a phone. The chips stand alone in their row (#1172).
    expect((await chip.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(32);
    await composer.focus();
    await chip.tap();
    await expect(composer).toHaveValue("Yes, add them");
    await expect(page.locator(".message.user")).toHaveCount(1);
    await expect(composer).toBeFocused();
  });

  test("a long press on a suggested reply opens its menu, and the lift puts nothing in the box (#1360)", async ({
    page,
  }) => {
    await logIn(page);
    await newChat(page);
    const composer = page.getByLabel("Message").first();
    await composer.fill("a weekend plan, held down");
    await page.getByRole("button", { name: "Send" }).first().click();
    const chip = page.getByRole("group", { name: "Suggested replies" }).getByRole("button", { name: "Maybe later" });
    await chip.evaluate(async (element) => {
      const box = element.getBoundingClientRect();
      const init = {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        isPrimary: true,
        clientX: box.x + 10,
        clientY: box.y + 5,
      };
      element.dispatchEvent(new PointerEvent("pointerdown", init));
      await new Promise((resolve) => setTimeout(resolve, 700));
      element.dispatchEvent(new PointerEvent("pointerup", init));
      element.dispatchEvent(new MouseEvent("click", init));
    });
    const menu = page.getByRole("menu", { name: "Actions for the suggested reply" });
    await expect(menu.getByRole("menuitem")).toHaveText(["Send", "Put in the box"]);
    await expect(composer).toHaveValue("");
    await menu.getByRole("menuitem", { name: "Send" }).tap();
    await expect(page.locator(".message.user").last()).toHaveText("YouMaybe later");
  });

  test("a tap on a suggested reply with the keyboard down leaves it down (#1230)", async ({ page }) => {
    await logIn(page);
    await newChat(page);
    const composer = page.getByLabel("Message").first();
    await composer.fill("a weekend plan, no keyboard");
    await page.getByRole("button", { name: "Send" }).first().click();
    const chip = page.getByRole("group", { name: "Suggested replies" }).getByRole("button", { name: "Maybe later" });
    await composer.blur();
    await chip.tap();
    await expect(composer).toHaveValue("Maybe later");
    await expect(page.locator(".message.user")).toHaveCount(1);
    // The focus would raise the keyboard over the chat. A tap on the box raises it when the person wants to edit.
    await expect(composer).not.toBeFocused();
  });

  test("a tap on a chat suggestion with the keyboard down leaves it down (#1282)", async ({ page }) => {
    await showNoWidgets(page);
    await logIn(page);
    await newChat(page);
    const composer = page.getByLabel("Message").first();
    const card = page.getByRole("group", { name: "Suggestions" }).getByRole("button").first();
    const text = (await card.innerText()).trim();
    await composer.blur();
    await card.tap();
    await expect(composer).toHaveValue(text);
    // The focus would raise the keyboard and move the page. A tap on the box raises it when the person wants to edit.
    await expect(composer).not.toBeFocused();
    await expect(page.locator(".message.user")).toHaveCount(0);
  });

  test("a tap on a chat suggestion with the keyboard up keeps it up (#1282)", async ({ page }) => {
    await showNoWidgets(page);
    await logIn(page);
    await newChat(page);
    const composer = page.getByLabel("Message").first();
    const card = page.getByRole("group", { name: "Suggestions" }).getByRole("button").first();
    const text = (await card.innerText()).trim();
    await composer.focus();
    await card.tap();
    await expect(composer).toHaveValue(text);
    await expect(composer).toBeFocused();
  });

  test("the suggested replies are small, and they stay above 24 px for a finger (#1172)", async ({ page }) => {
    await logIn(page);
    await newChat(page);
    const composer = page.getByLabel("Message").first();
    await composer.fill("a weekend plan in little chips");
    await page.getByRole("button", { name: "Send" }).first().click();
    const chip = page.getByRole("group", { name: "Suggested replies" }).getByRole("button", { name: "Maybe later" });
    await expect(chip).toBeVisible();
    // Smaller than the 14 px text of the message box.
    expect(await chip.evaluate((element) => parseFloat(getComputedStyle(element).fontSize))).toBeLessThan(14);
    // WCAG 2.2 AA asks for 24 px. The chips stand alone in their row, so no other target is close.
    const height = (await chip.boundingBox())?.height ?? 0;
    expect(height).toBeLessThanOrEqual(32);
    expect(height).toBeGreaterThanOrEqual(24);
  });

  test("a chat that opens leaves the message box without the focus, so the keyboard stays down", async ({ page }) => {
    await logIn(page);
    await newChat(page);
    await expect(page.getByLabel("Message").first()).toBeEnabled();
    await expect(page.getByLabel("Message").first()).not.toBeFocused();
  });

  test("the tab bar hides while the keyboard is up, and comes back when it closes, also with the focus kept (#1272)", async ({
    page,
  }) => {
    await logIn(page);
    await newChat(page);
    const tabs = page.getByRole("navigation", { name: "Main" });
    const composer = page.getByLabel("Message").first();
    await expect(tabs).toBeVisible();
    // A keyboard makes the visible part of the page lower. Playwright has no keyboard, so a lower view stands in for it.
    await composer.focus();
    await page.setViewportSize({ width: 375, height: 450 });
    await expect(tabs).toBeHidden();
    // The keyboard's own button and Back close it, and the focus stays in the box.
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(composer).toBeFocused();
    await expect(tabs).toBeVisible();
    await page.setViewportSize({ width: 375, height: 450 });
    await expect(tabs).toBeHidden();
    await composer.blur();
    await expect(tabs).toBeVisible();
  });

  test("a focused text field with no keyboard keeps the tab bar (#1272)", async ({ page }) => {
    await logIn(page);
    await newChat(page);
    await page.getByLabel("Message").first().focus();
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  });

  test("a split screen that makes the window lower keeps the tab bar while the person types (#1272)", async ({
    page,
  }) => {
    await logIn(page);
    await newChat(page);
    const tabs = page.getByRole("navigation", { name: "Main" });
    await page.setViewportSize({ width: 375, height: 450 });
    // The resize event comes at the next frame. A focus before it would look like a keyboard that opens (#1275).
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    await page.getByLabel("Message").first().focus();
    await expect(tabs).toBeVisible();
  });

  test("an Android keyboard makes the page lower, so the message box and Send show over it (#1272)", async ({
    page,
  }) => {
    await logIn(page);
    await newChat(page);
    // By default, Android Chrome makes only the visible part lower, and the keyboard covers the foot of the page.
    // Playwright cannot show that resize, so the viewport tag is the check.
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
      "content",
      /interactive-widget=resizes-content/,
    );
  });
});
