import { expect, type Page } from "@playwright/test";

// Logging in to the demo server.

export const token = "e2e-demo-token";

export const vaultPassword = "a long demo password";

export async function logIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByLabel(/Token/).fill(token);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
}
