import { expect, test, type Locator } from "@playwright/test";
import { expectPillOn } from "./support/layout.ts";
import { logIn } from "./support/login.ts";
import { clickNewChat, openSettings } from "./support/navigation.ts";
import { answerInNewClone, newProjectChat, openExampleApp } from "./support/projects.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Settings: the theme applies at once and stays in this browser, and no density choice shows (#1316)", async ({
  page,
}) => {
  await logIn(page);
  await openSettings(page, "Personalize");
  await page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Dark" }).click();
  await expect(page.getByRole("group", { name: "Density" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "System" })).toHaveAttribute("aria-pressed", "false");
  // One pill slides to the choice, so the options read as one control with one choice (#1314).
  await expectPillOn(page.getByRole("group", { name: "Theme" }), "Dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("Settings: on a narrow phone, the tab bar fits and buttons keep their shape (#413)", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  await page.setViewportSize({ width: 360, height: 812 });
  await logIn(page);
  await openSettings(page, "Personalize");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const tabBar = await page.getByRole("navigation", { name: "Main" }).boundingBox();
  expect(tabBar).not.toBeNull();
  expect((tabBar?.x ?? 0) + (tabBar?.width ?? 0)).toBeLessThanOrEqual(360);
  // A phone button is 36 px tall at least, so a short label with narrow sides becomes a circle, not a pill.
  const edit = await page
    .getByRole("region", { name: "Eva's rules" })
    .getByRole("button", { name: "Edit", exact: true })
    .boundingBox();
  expect(edit).not.toBeNull();
  expect(edit?.width ?? 0).toBeGreaterThan(edit?.height ?? 0);
});

test("Settings: the phone buttons are short, but keep a finger's target (#1316)", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  await logIn(page);
  await openSettings(page, "Personalize");
  const heights = (): Promise<number[]> =>
    page
      .locator("main button:visible")
      .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
  const restart = await page.getByRole("button", { name: "Restart Eva" }).boundingBox();
  expect(restart?.height ?? 0).toBeLessThan(44);
  expect(Math.min(...(await heights()))).toBeGreaterThanOrEqual(36);
});

test("Settings: a seed colour changes the whole palette and stays in this browser", async ({ page }) => {
  await logIn(page);
  const accent = (): Promise<string> =>
    page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent"));
  const before = await accent();
  await openSettings(page, "Personalize");
  const colours = page.getByRole("group", { name: "Colour" });
  await expect(colours.getByRole("button")).toHaveCount(15);
  await expect(colours.getByRole("button", { name: "EVE blue" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Selected: EVE blue")).toBeVisible();
  await colours.getByRole("button", { name: "Violet" }).click();
  await expect(colours.getByRole("button", { name: "Violet" })).toHaveAttribute("aria-pressed", "true");
  await expect(colours.getByRole("button", { name: "EVE blue" })).toHaveAttribute("aria-pressed", "false");
  expect(await accent()).not.toBe(before);
  // The free colour is the last swatch of the row, so it sits inside the same group.
  await colours.getByLabel("Any colour").fill("#123abc");
  await expect(page.getByText("Selected: #123ABC")).toBeVisible();
  await expect(colours.getByRole("button", { name: "Violet" })).toHaveAttribute("aria-pressed", "false");
  // The address keeps the page, so the reload opens Personalize again.
  await page.reload();
  await expect(page.getByLabel("Any colour")).toHaveValue("#123abc");
});

test("Settings: the eyes beside a Project chat's answers take their own colour", async ({ page }) => {
  test.skip(test.info().project.name === "phone", "A phone hides the visor beside each answer.");
  const besideAnswer = (text: string): Locator =>
    page.locator(".msg", { has: page.locator(".message.answer", { hasText: text }) }).locator(".mk");
  const assistantTitle = `Assistant eyes (${test.info().project.name})`;
  const projectTitle = `Project eyes (${test.info().project.name})`;
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill(assistantTitle);
  await composer.press("Control+Enter");
  await expect(besideAnswer(assistantTitle)).toBeVisible();
  await expect(besideAnswer(assistantTitle)).not.toHaveClass(/project-eyes/);

  await openSettings(page, "Personalize");
  const eyes = page.getByRole("group", { name: "Project eyes" });
  await expect(eyes.getByRole("button", { name: "Violet" })).toHaveAttribute("aria-pressed", "true");
  await eyes.getByRole("button", { name: "Teal" }).click();
  await expect(eyes.getByRole("button", { name: "Teal" })).toHaveAttribute("aria-pressed", "true");
  // The seed stays EVE blue: only the eyes of a Project chat change.
  const seeds = page.getByRole("group", { name: "Colour" });
  await expect(seeds.getByRole("button", { name: "EVE blue" })).toHaveAttribute("aria-pressed", "true");

  await openExampleApp(page);
  await newProjectChat(page);
  await composer.fill(projectTitle);
  await composer.press("Control+Enter");
  await answerInNewClone(page, projectTitle);
  const visor = besideAnswer(projectTitle);
  await expect(visor).toHaveClass(/project-eyes/);
  // The colour can apply a moment after the class, so the check reads both values again until they agree.
  await expect
    .poll(async () => {
      const eye = await visor.evaluate((element) => getComputedStyle(element).getPropertyValue("--eye"));
      const hue = await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--project-eye-h").trim(),
      );
      return hue !== "" && eye.includes(hue);
    })
    .toBe(true);
});
