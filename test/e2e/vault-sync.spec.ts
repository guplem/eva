import { expect, test } from "@playwright/test";
import { style, tokenColour } from "./support/layout.ts";
import { logIn } from "./support/login.ts";
import { openSettings } from "./support/navigation.ts";
import { planConflict } from "./support/vault.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Settings: the vault sync state shows a conflict, its picks and the held-back files", async ({ page }) => {
  let conflictState: Record<string, unknown> = {};
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = (await response.json()) as { vaultSync: Record<string, unknown> };
    status.vaultSync = {
      ...status.vaultSync,
      status: "conflict",
      lastError: "Notes/plan.md has a conflict.",
      withheldFiles: [
        { path: "Notes/keys.md", reason: "secret" },
        { path: "Media/film.mov", reason: "too_large" },
      ],
    };
    conflictState = status.vaultSync;
    await route.fulfill({ response, json: status });
  });
  // The demo vault has no conflict, so the browser plays the conflict list as well.
  await page.route("**/api/vault/conflicts", (route) =>
    route.fulfill({
      json: { state: conflictState, conflicts: [planConflict] },
    }),
  );
  await logIn(page);
  await openSettings(page, "Vault and sync");
  const sync = page.getByRole("region", { name: "Vault sync" });
  await expect(sync).toContainText("Conflict: Notes/plan.md has a conflict.");
  const card = sync.getByRole("region", { name: "Conflict: Notes/plan.md" });
  await expect(card).toContainText("plan.md changed here and on the remote");
  await expect(card.locator(".diff .a")).toHaveText(["- [ ] Thursday demo at 9", "- [ ] Buy coffee"]);
  await expect(sync.getByRole("group", { name: "Notes/plan.md" })).toBeVisible();
  await expect(sync.getByRole("button", { name: "Keep mine: Notes/plan.md" })).toBeVisible();
  await expect(sync.getByRole("button", { name: "Keep theirs: Notes/plan.md" })).toBeVisible();
  await expect(sync.getByRole("button", { name: "Keep both: Notes/plan.md" })).toBeVisible();
  await expect(sync).toContainText("Notes/keys.md (looks like a secret)");
  await expect(sync).toContainText("Media/film.mov (larger than 50 MB)");
});

test("Settings: a vault sync error is red, and a conflict that waits for the person is amber (issue #208)", async ({
  page,
}) => {
  let status: "error" | "conflict" = "error";
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { vaultSync: Record<string, unknown> };
    body.vaultSync = { ...body.vaultSync, status, lastError: "The push failed." };
    await route.fulfill({ response, json: body });
  });
  await page.route("**/api/vault/conflicts", (route) => route.fulfill({ json: { state: null, conflicts: [] } }));
  await logIn(page);
  await openSettings(page, "Vault and sync");
  const pill = page.getByRole("region", { name: "Vault sync" }).locator(".pill");
  await expect(pill).toHaveText("Error");
  expect(await style(pill, "backgroundColor")).toBe(await tokenColour(page, "--bad-bg"));
  status = "conflict";
  await page.reload();
  await expect(pill).toHaveText("Conflict");
  expect(await style(pill, "backgroundColor")).toBe(await tokenColour(page, "--warn-bg"));
});

test("Settings: with the automatic sync off, the sync card says so, and that Sync now sends the notes (#215)", async ({
  page,
}) => {
  let autoSync = false;
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...body, vaultAutoSync: autoSync } });
  });
  await logIn(page);
  await openSettings(page, "Vault and sync");
  const sync = page.getByRole("region", { name: "Vault sync" });
  await expect(sync).toContainText("Automatic sync is off. Press Sync now to send your notes.");
  autoSync = true;
  await page.reload();
  await expect(sync.locator(".pill")).toBeVisible();
  await expect(sync).not.toContainText("Automatic sync is off");
});
