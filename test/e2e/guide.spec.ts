import { expect, test } from "@playwright/test";
import { logIn } from "./support/login.ts";
import { openSettings } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Settings: the guide shows the docs, and the search opens a doc at its heading (issue 708)", async ({ page }) => {
  // The test reads the real docs: it needs the headings "Chats" and "Vault conflicts" in reference.md,
  // "More than one Eva on a computer" in setup.md, and the link to it in reference.md.
  await logIn(page);
  await openSettings(page, "Guide");
  await page.getByRole("list", { name: "Parts of Eva reference" }).getByRole("link", { name: "Chats" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Eva reference");
  await expect(page.getByRole("heading", { name: "Chats", level: 2 })).toBeInViewport();
  // A link between the docs stays in the app.
  await page.getByRole("link", { name: "More than one Eva on a computer" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Install Eva, step by step");
  await expect(page.getByRole("heading", { name: "More than one Eva on a computer" })).toBeInViewport();
  await page.getByLabel("Search settings").fill("vault conflicts");
  const results = page.getByRole("list", { name: "Guide results" });
  await results.getByRole("button", { name: /^Vault conflicts/ }).click();
  await expect(page).toHaveURL(/#\/settings\/guide\/reference\/vault-conflicts$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Eva reference");
  await expect(page.getByRole("heading", { name: "Vault conflicts", level: 3 })).toBeInViewport();
  await expect(page.getByRole("heading", { name: "Vault conflicts", level: 3 })).toBeFocused();
  // A link to the heading that the address already names still scrolls to it.
  await page.locator(".settings-content").evaluate((box) => box.scrollTo({ top: 0 }));
  await page.locator(".guide-body").getByRole("link", { name: "Vault conflicts" }).click();
  await expect(page.getByRole("heading", { name: "Vault conflicts", level: 3 })).toBeInViewport();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Install Eva, step by step");
});

test('Settings: a "?" opens the guide at the part that explains the card, and Back returns (issue 709)', async ({
  page,
}) => {
  await logIn(page);
  await openSettings(page, "Vault and sync");
  await page.getByRole("link", { name: /^Help on .+: Vault sync$/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Eva reference");
  await expect(page.getByRole("heading", { name: "Vault sync", level: 2 })).toBeInViewport();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Vault and sync");
  // A setup step has its own "?".
  await page.goto("/#/settings/setup/telegram");
  await page.getByRole("link", { name: /^Help on .+: Connect Telegram \(optional\)$/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Install Eva, step by step");
  await expect(page.getByRole("heading", { name: "Connect Telegram (optional)", level: 2 })).toBeInViewport();
});

test('Notifications: the "?" opens the guide at its heading, though Settings still loads (#1326)', async ({ page }) => {
  await logIn(page);
  await page.goto("/#/notifications");
  // Slow settings make the race sure: the doc shows only after they load.
  await page.route("**/api/settings", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.getByRole("link", { name: /^Help: Problems and alerts$/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Eva reference");
  await expect(page.getByRole("heading", { name: "Problems and alerts", level: 2 })).toBeInViewport();
});
