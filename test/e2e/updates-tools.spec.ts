import { expect, test, type Locator, type Page } from "@playwright/test";
import { logIn } from "./support/login.ts";
import { openSettings } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Settings: the Versions card shows the shape of its list while it reads", async ({ page }) => {
  let answer = (): void => undefined;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/versions", async (route) => {
    await answered;
    await route.continue();
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Versions" });
  await expect(card.getByRole("status")).toHaveText("Reading the versions…");
  await expect(card.locator(".skeleton-fact").first()).toBeVisible();
  const skeletonRows = card.locator(".skeleton-fact");
  const skeletonPitch = await rowPitch(skeletonRows.nth(0), skeletonRows.nth(1));
  answer();
  await expect(card.locator("dl.facts")).toBeVisible();
  await expect(card.locator(".skeleton")).toHaveCount(0);
  // Eva and git have no button, so their rows have the plain height of a fact.
  const names = card.locator("dl.facts dt");
  expect(skeletonPitch).toBeCloseTo(await rowPitch(names.nth(0), names.nth(1)), 0);
});

/** The distance from the top of one row to the top of the next. */
async function rowPitch(first: Locator, second: Locator): Promise<number> {
  const [a, b] = await Promise.all([first.boundingBox(), second.boundingBox()]);
  if (a === null || b === null) throw new Error("A row has no box.");
  return b.y - a.y;
}

test("Settings: the Versions card installs a missing tool and shows the new version", async ({ page }) => {
  let installed = false;
  const posts: unknown[] = [];
  await page.route("**/api/versions/latest", async (route) => {
    await route.fulfill({ json: [{ program: "uv", latest: "0.9.0" }] });
  });
  await page.route("**/api/versions", async (route) => {
    const tool = (program: string, version: string | null, installable: boolean, tooOld = false): object => ({
      program,
      feature: "a test",
      version,
      installable,
      tooOld,
    });
    await route.fulfill({
      json: {
        eva: "1.0.0",
        tools: [
          tool("git", "2.50.0", false),
          tool("claude", "2.1.300", true),
          tool("uv", "0.9.0", true),
          tool("gh", installed ? "2.62.0" : "2.4.0", true, !installed),
        ],
        voiceNotes: { missing: [], on: true },
      },
    });
  });
  await page.route("**/api/tools/install", async (route) => {
    posts.push(route.request().postDataJSON());
    installed = true;
    await route.fulfill({ json: { ok: true, message: "Installed gh." } });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Versions" });
  await expect(card.getByText("2.4.0, too old")).toBeVisible();
  // git has no installer in Eva, uv is the latest, and Eva cannot tell for claude.
  await expect(card.getByRole("button")).toHaveText(["Update", "Update"]);
  await card.getByRole("button").nth(1).click();
  await expect(card.getByText("Installed gh.")).toBeVisible();
  await expect(card.getByText("2.62.0")).toBeVisible();
  expect(posts).toEqual([{ program: "gh" }]);
});

/** Versions with claude, pi and gh installed, for the tests of the latest versions. */
async function routeToolVersions(page: Page, claude: () => string): Promise<void> {
  await page.route("**/api/versions", async (route) => {
    const tool = (program: string, version: string): object => ({
      program,
      feature: "a test",
      version,
      installable: true,
      tooOld: false,
    });
    await route.fulfill({
      json: {
        eva: "1.0.0",
        tools: [tool("claude", claude()), tool("pi", "1.3.0"), tool("gh", "2.62.0")],
        voiceNotes: { missing: [], on: true },
      },
    });
  });
}

test("Settings: the Versions card shows Update only for a tool with a newer version", async ({ page }) => {
  let answer = (): void => undefined;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await routeToolVersions(page, () => "2.1.300");
  await page.route("**/api/versions/latest", async (route) => {
    await answered;
    await route.fulfill({
      json: [
        { program: "claude", latest: "2.1.300" },
        { program: "pi", latest: "1.4.0" },
        { program: "gh", latest: null },
      ],
    });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Versions" });
  // Until the latest versions answer, no Update button can start an install of a tool that is up to date.
  await expect(card.getByRole("button", { name: "Update" })).toHaveCount(3);
  for (const button of await card.getByRole("button", { name: "Update" }).all()) await expect(button).toBeDisabled();
  answer();
  await expect(card.getByText("1.3.0 (1.4.0 available)")).toBeVisible();
  // claude is the latest; Eva cannot tell for gh, so its button stays.
  await expect(card.getByRole("button")).toHaveText(["Update", "Update"]);
  await expect(card.getByRole("button").first()).toHaveClass(/primary/);
  await expect(card.getByRole("button").nth(1)).toHaveClass(/ghost/);
  await expect(page.getByRole("region", { name: "Claude Code update" })).toHaveCount(0);
});

test("Settings: Update all installs each clear update in turn, then opens the Eva version dialog", async ({ page }) => {
  const status = {
    kind: "executable",
    frequency: "daily",
    install: "minor",
    phase: "idle",
    current: "0.2.0",
    latest: "0.3.0",
    available: true,
    target: "0.3.0",
    heldBack: null,
    releases: [
      { version: "0.3.0", notes: "", level: "minor", summary: "", headline: "Voice notes.", publishedAt: null },
    ],
    lastCheckAt: null,
    lastError: null,
    failedStep: null,
    failingSince: null,
  };
  await page.route("**/api/update/check", async (route) => {
    await route.fulfill({ json: status });
  });
  await page.route("**/api/update", async (route) => {
    await route.fulfill({ json: status });
  });
  const posts: unknown[] = [];
  await page.route("**/api/versions/latest", async (route) => {
    await route.fulfill({ json: [{ program: "pi", latest: "1.4.0" }] });
  });
  await page.route("**/api/versions", async (route) => {
    const tool = (program: string, version: string, tooOld = false): object => ({
      program,
      feature: "a test",
      version,
      installable: true,
      tooOld,
    });
    await route.fulfill({
      json: {
        eva: "0.2.0",
        // Eva cannot tell whether gh is old, so Update all leaves it.
        tools: [tool("pi", "1.3.0"), tool("uv", "0.1.0", true), tool("gh", "2.62.0")],
        voiceNotes: { missing: ["ffmpeg"], on: false },
      },
    });
  });
  await page.route("**/api/tools/install", async (route) => {
    const body = route.request().postDataJSON() as { program: string };
    posts.push(body.program);
    await route.fulfill({
      json: body.program === "uv" ? { ok: false, message: "uv failed." } : { ok: true, message: "Updated pi." },
    });
  });
  await page.route("**/api/voice-notes/install", async (route) => {
    posts.push("voice notes");
    await route.fulfill({ json: { ok: true, message: "Installed voice notes." } });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Versions" });
  await card.getByRole("button", { name: "Update all" }).click();
  const dialog = page.getByRole("dialog", { name: "Update to a version" });
  await expect(dialog.getByRole("radio", { name: /v0\.3\.0/ })).toBeChecked();
  expect(posts).toEqual(["pi", "uv", "voice notes"]);
  // The note joins every result, so the failed install stays in it.
  await expect(card.getByRole("status").filter({ hasText: "uv failed." })).toContainText("Installed voice notes.");
  await expect(card.getByRole("status").filter({ hasText: "uv failed." })).toHaveClass(/warning/);
});

test("Settings: Update all opens no version dialog when Eva started her own update meanwhile", async ({ page }) => {
  const idle = {
    kind: "executable",
    frequency: "hourly",
    install: "minor",
    phase: "idle",
    current: "0.2.0",
    latest: "0.3.0",
    available: true,
    target: "0.3.0",
    heldBack: null,
    releases: [
      { version: "0.3.0", notes: "", level: "minor", summary: "", headline: "Voice notes.", publishedAt: null },
    ],
    lastCheckAt: null,
    lastError: null,
    failedStep: null,
    failingSince: null,
  };
  // The automatic update starts while the tools install.
  let installed = false;
  const status = (): object => (installed ? { ...idle, phase: "updating" } : idle);
  await page.route("**/api/update/check", async (route) => {
    await route.fulfill({ json: status() });
  });
  await page.route("**/api/update", async (route) => {
    await route.fulfill({ json: status() });
  });
  await page.route("**/api/versions/latest", async (route) => {
    await route.fulfill({ json: [{ program: "pi", latest: "1.4.0" }] });
  });
  await page.route("**/api/versions", async (route) => {
    await route.fulfill({
      json: {
        eva: "0.2.0",
        tools: [{ program: "pi", feature: "a test", version: "1.3.0", installable: true, tooOld: false }],
        voiceNotes: { missing: [], on: true },
      },
    });
  });
  await page.route("**/api/tools/install", async (route) => {
    installed = true;
    await route.fulfill({ json: { ok: true, message: "Updated pi." } });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Versions" });
  await card.getByRole("button", { name: "Update all" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Updated pi." })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Update to a version" })).toHaveCount(0);
});

test("Settings: the claude Update button runs claude update and shows its result", async ({ page }) => {
  const posts: string[] = [];
  let finished = false;
  await routeToolVersions(page, () => (finished ? "2.2.0" : "2.1.0"));
  await page.route("**/api/versions/latest", async (route) => {
    await route.fulfill({ json: [{ program: "claude", latest: "2.2.0" }] });
  });
  await page.route("**/api/update/engine", async (route) => {
    if (route.request().method() === "POST") {
      posts.push("POST");
      await route.fulfill({ json: { phase: "updating", last: null } });
      return;
    }
    const last = { outcome: "updated", before: "2.1.0", after: "2.2.0", detail: null, at: "2026-10-17T10:00:00Z" };
    await route.fulfill({ json: finished ? { phase: "idle", last } : { phase: "idle", last: null } });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Versions" });
  await expect(card.getByText("2.1.0 (2.2.0 available)")).toBeVisible();
  finished = true;
  await card.getByRole("button", { name: "Update" }).first().click();
  await expect(card.getByText("Claude Code: updated from 2.1.0 to 2.2.0; the next turn uses it")).toBeVisible({
    timeout: 10_000,
  });
  // The row reads the new version, which is the latest, so its button goes.
  await expect(card.getByText("2.2.0", { exact: true })).toBeVisible();
  expect(posts).toEqual(["POST"]);
});

test("Settings: a page opened during the engine update follows it, past a failed read", async ({ page }) => {
  let reads = 0;
  await routeToolVersions(page, () => "2.1.0");
  await page.route("**/api/update/engine", async (route) => {
    reads += 1;
    if (reads === 2) {
      await route.abort();
      return;
    }
    const last = { outcome: "up_to_date", before: "2.1.0", after: "2.1.0", detail: null, at: "2026-10-17T10:00:00Z" };
    await route.fulfill({ json: reads === 1 ? { phase: "waiting_for_idle", last: null } : { phase: "idle", last } });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Versions" });
  await expect(
    card.getByText("Claude Code: the update starts when the running chats and Eva's own update end"),
  ).toBeVisible();
  await expect(card.getByRole("button", { name: "Updating…" })).toBeDisabled();
  // No other tool installs while claude updates.
  await expect(card.getByRole("button", { name: "Update", exact: true })).toHaveCount(2);
  for (const button of await card.getByRole("button", { name: "Update", exact: true }).all())
    await expect(button).toBeDisabled();
  await expect(card.getByText("Claude Code: 2.1.0 is the latest")).toBeVisible({ timeout: 15_000 });
  await expect(card.getByRole("button").first()).toHaveText("Update");
  await expect(card.getByRole("button").first()).toBeEnabled();
});
