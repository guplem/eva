import { expect, test, type Page, type Route } from "@playwright/test";
import { openCenter, openHomeBell } from "./support/alerts.ts";
import { sendFirstMessage } from "./support/chat.ts";
import { logIn } from "./support/login.ts";
import { planConflict } from "./support/vault.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

/** Plays the status with these open problems, and with the sync state changed as given. */
async function routeProblems(
  page: Page,
  problems: readonly { key: string; level: "warn" | "error"; message: string; hidden?: boolean }[],
  vaultSync: Record<string, unknown> = {},
): Promise<void> {
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = (await response.json()) as Record<string, unknown> & { vaultSync: Record<string, unknown> };
    await route.fulfill({
      response,
      json: {
        ...status,
        vaultSync: { ...status.vaultSync, ...vaultSync },
        problems: problems.map((problem) => problem.message),
        problemDetails: problems,
      },
    });
  });
}

test("the visor counts the open problems, and its center lists each with the button that fixes it", async ({
  page,
}) => {
  await routeProblems(page, [
    { key: "update", level: "error", message: "The update install failed." },
    { key: "eva_work:demo-water-plants", level: "warn", message: "Water the plants failed." },
  ]);
  await logIn(page);
  const visor = page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor");
  await expect(visor).toHaveAccessibleName("Eva: 2 problems need you");
  await expect(visor.locator(".nav-badge")).toHaveText("2");
  // An unread error makes the crosses glow red and pulse.
  await expect(visor.locator(".mk")).toHaveClass(/alarm/);
  // No page shows the problems as a banner anymore.
  await expect(page.getByRole("region", { name: "Needs you" })).toHaveCount(0);
  // The bell of the home page shows the same count as the visor (#761).
  const bell = await openHomeBell(page);
  await expect(bell).toHaveAccessibleName("Notifications: 2 problems need you");
  await expect(bell.locator(".nav-badge.bad")).toHaveText("2");
  await bell.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Notifications");
  await expect(visor).not.toHaveAttribute("aria-current", "page");
  // The person already looks, so the error stays still.
  await expect(visor.locator(".mk")).not.toHaveClass(/alarm/);
  const needs = page.getByRole("region", { name: "Needs you" });
  await expect(needs).toContainText("The update install failed.");
  // A failed run of Eva's work opens its Thing (#1417).
  await needs.getByRole("button", { name: "Open Eva's work" }).click();
  await expect(page).toHaveURL(/#\/eva-work\/demo-water-plants$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Water the plants");
  await openCenter(page);
  await page.getByRole("region", { name: "Needs you" }).getByRole("button", { name: "Open Settings" }).click();
  // Settings opens on the card that fixes the problem, as a search result does (#799).
  await expect(page).toHaveURL(/#\/settings\/updates\/eva-updates$/);
  await expect(page.getByRole("region", { name: "Eva updates" })).toBeInViewport();
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the vault structure warning opens Settings on the Vault structure card (#801)", async ({ page }) => {
  await routeProblems(page, [
    {
      key: "vault_structure",
      level: "warn",
      message: "A new vault structure (version 3) is ready. Your vault is at version 2.",
    },
  ]);
  await logIn(page);
  await openCenter(page);
  const needs = page.getByRole("region", { name: "Needs you" });
  await expect(needs).toContainText("A new vault structure (version 3) is ready.");
  await expect(needs.getByRole("button", { name: "Dismiss" })).toBeVisible();
  await needs.getByRole("button", { name: "Open Settings" }).click();
  await expect(page).toHaveURL(/#\/settings\/vault\/vault-structure$/);
  await expect(page.getByRole("region", { name: "Vault structure" })).toBeInViewport();
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the center keeps its settings gear beside the title, and its two tabs below (#1315)", async ({ page }) => {
  const entry = { seq: 1, key: "update", level: "news", message: "Eva updated to 9.9.9.", read: false };
  await page.route("**/api/notifications", (route) =>
    route.fulfill({ json: { entries: [{ ...entry, at: new Date().toISOString() }] } }),
  );
  await logIn(page);
  await openCenter(page);
  const title = await page.getByRole("heading", { name: "Notifications", level: 1 }).boundingBox();
  const gear = page.locator(".notification-center").getByRole("button", { name: /^Settings/ });
  const gearBox = await gear.boundingBox();
  // The gear shares the row of the title, at its right, on a computer and on a phone.
  expect(gearBox!.y).toBeLessThan(title!.y + title!.height);
  expect(gearBox!.x).toBeGreaterThan(title!.x + title!.width);
  // The "?" of the page sits just after the title, on its line, not beside the gear (#1327).
  const help = await page.getByRole("link", { name: /^Help: / }).boundingBox();
  // The heading's box can be wider than its words, so measure the words.
  const titleEnd = await page.getByRole("heading", { name: "Notifications", level: 1 }).evaluate((heading) => {
    const range = document.createRange();
    range.selectNodeContents(heading);
    return range.getBoundingClientRect().right;
  });
  expect(help!.x - titleEnd).toBeLessThan(24);
  expect(Math.abs(help!.y + help!.height / 2 - (title!.y + title!.height / 2))).toBeLessThan(3);
  const tabs = page.getByRole("tablist", { name: "Notifications" });
  await expect(tabs.getByRole("tab")).toHaveText([/^Problems/, /^Updates/]);
  const problemsTab = await tabs.getByRole("tab", { name: /^Problems/ }).boundingBox();
  // The header lines up with the column of the content.
  expect(Math.abs(title!.x - problemsTab!.x)).toBeLessThan(2);
  // "Mark all as read" reads the updates, so it shows on their tab only.
  await tabs.getByRole("tab", { name: /^Problems/ }).click();
  await expect(page.getByRole("button", { name: "Mark all as read" })).toHaveCount(0);
  await tabs.getByRole("tab", { name: /^Updates/ }).click();
  await expect(page.getByRole("button", { name: "Mark all as read" })).toBeVisible();
  await gear.click();
  await expect(page).toHaveURL(/#\/settings/);
});

/** Plays the problems as Eva keeps them, with each dismiss, snooze and bring back that the page sends (#1315). */
async function routeProblemMarks(
  page: Page,
  problems: { key: string; level: "warn" | "error"; message: string; hidden: boolean; snoozedUntil?: string }[],
): Promise<unknown[]> {
  const sent: unknown[] = [];
  const status = async (route: Route, url: string): Promise<void> => {
    const response = await route.fetch({ url });
    const json = (await response.json()) as Record<string, unknown>;
    await route.fulfill({
      json: { ...json, problems: problems.map((problem) => problem.message), problemDetails: problems },
    });
  };
  await page.route("**/api/status", (route) => status(route, route.request().url()));
  for (const path of ["hide", "show"]) {
    await page.route(`**/api/problems/${path}`, async (route) => {
      const body = route.request().postDataJSON() as { key: string; until?: string };
      sent.push({ path, ...body });
      const problem = problems.find((candidate) => candidate.key === body.key);
      if (problem !== undefined) {
        problem.hidden = path === "hide";
        if (body.until === undefined) delete problem.snoozedUntil;
        else problem.snoozedUntil = body.until;
      }
      await status(route, route.request().url().replace(`/api/problems/${path}`, "/api/status"));
    });
  }
  return sent;
}

test("a problem can be snoozed until tomorrow, dismissed, and brought back (#1315)", async ({ page }) => {
  const sent = await routeProblemMarks(page, [
    { key: "update", level: "warn", message: "Eva could not check for updates for 2 hours.", hidden: false },
    {
      key: "machine:laptop:windows_search",
      level: "warn",
      message: "On laptop: Windows Search failed.",
      hidden: false,
    },
  ]);
  await logIn(page);
  const visor = page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor");
  await expect(visor).toHaveAccessibleName("Eva: 2 problems need you");
  await openCenter(page);
  await expect(page.getByRole("tab", { name: /^Problems/ })).toHaveAttribute("aria-selected", "true");
  const needs = page.getByRole("region", { name: "Needs you" });
  // A problem of another computer gets the same buttons: the phone can set it aside.
  const laptop = needs.locator(".notice").filter({ hasText: "Windows Search" });
  await laptop.getByRole("button", { name: "Remind me tomorrow" }).click();
  await expect(needs).not.toContainText("Windows Search");
  await needs
    .locator(".notice")
    .filter({ hasText: "check for updates" })
    .getByRole("button", { name: "Dismiss" })
    .click();
  await expect(visor).toHaveAccessibleName(/^Eva: Eva is online/);
  await expect(visor.locator(".nav-badge")).toHaveCount(0);
  const folded = page.locator(".center-set-aside");
  await expect(folded.locator("summary")).toHaveText("Snoozed and dismissed (2)");
  await folded.locator("summary").click();
  const aside = page.getByRole("region", { name: "Snoozed and dismissed" });
  await expect(aside.locator(".notice").filter({ hasText: "Windows Search" })).toContainText(
    "Snoozed · Back tomorrow at",
  );
  await expect(aside.locator(".notice").filter({ hasText: "check for updates" })).toContainText("Dismissed");
  await aside
    .locator(".notice")
    .filter({ hasText: "check for updates" })
    .getByRole("button", { name: "Bring back" })
    .click();
  await expect(needs).toContainText("Eva could not check for updates");
  await expect(visor).toHaveAccessibleName("Eva: 1 problem needs you");
  // The page shows each tap at once, so the last request can still be on its way.
  await expect.poll(() => sent.length).toBe(3);
  const [snooze, dismiss, bringBack] = sent as { path: string; key: string; until?: string }[];
  expect(snooze?.key).toBe("machine:laptop:windows_search");
  // The page sends 09:00 tomorrow on the device's clock.
  const until = new Date(snooze?.until ?? "");
  expect([until.getHours(), until.getMinutes()]).toEqual([9, 0]);
  expect(dismiss).toEqual({ path: "hide", key: "update" });
  expect(bringBack).toEqual({ path: "show", key: "update" });
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a set-aside problem changes no face, and the home line about a problem opens the center (#1315)", async ({
  page,
}) => {
  const problems = [
    { key: "machine:laptop:windows_search", level: "warn", message: "On laptop: Windows Search failed.", hidden: true },
  ] as { key: string; level: "warn" | "error"; message: string; hidden: boolean }[];
  await routeProblemMarks(page, problems);
  await logIn(page);
  await openCenter(page);
  // The demo can have setup steps left, so the center can open on either tab.
  await page.getByRole("tab", { name: /^Problems/ }).click();
  // The folded list counts the problem, so the status with it has loaded.
  await expect(page.locator(".center-set-aside summary")).toHaveText("Snoozed and dismissed (1)");
  await page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor").click();
  await expect(page).toHaveURL(/#\/home$/);
  // The greeting shows, so a missing line means that no problem needs the person.
  await expect(page.locator(".new-chat").first()).toBeVisible();
  await expect(page.getByText(/problems? (needs you|need you|is still open)/)).toHaveCount(0);
  await openCenter(page);
  await page.getByRole("tab", { name: /^Problems/ }).click();
  await page.locator(".center-set-aside summary").click();
  await page.getByRole("region", { name: "Snoozed and dismissed" }).getByRole("button", { name: "Bring back" }).click();
  await page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor").click();
  const line = page.getByRole("button", { name: "1 problem needs you." });
  await line.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Notifications");
  await expect(page.getByRole("region", { name: "Needs you" })).toContainText("Windows Search failed.");
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a dismiss that fails brings the problem back and says why", async ({ page }) => {
  await routeProblems(page, [{ key: "update", level: "warn", message: "Eva could not check for updates." }]);
  await page.route("**/api/problems/hide", (route) =>
    route.fulfill({ status: 500, json: { error: "Eva could not save the hidden problems." } }),
  );
  await logIn(page);
  await openCenter(page);
  const needs = page.getByRole("region", { name: "Needs you" });
  await needs.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByRole("alert")).toContainText("Eva could not save the hidden problems.");
  await expect(needs.getByRole("button", { name: "Dismiss" })).toBeVisible();
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the center lists the history by day, and marks an entry or every entry as read (#566)", async ({ page }) => {
  const at = new Date().toISOString();
  let entries = [
    { seq: 1, key: "update", level: "news", message: "Eva updated to 9.9.9.", at, read: false },
    { seq: 2, key: "telegram_poll", level: "resolved", message: "Telegram works again.", at, read: false },
  ];
  // With no setup step left, only the history lights the dot.
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...status, setupMissing: 0 } });
  });
  await page.route("**/api/notifications", (route) => route.fulfill({ json: { entries } }));
  const reads: unknown[] = [];
  await page.route("**/api/notifications/read", async (route) => {
    const body = route.request().postDataJSON() as { seqs?: number[]; all?: true };
    reads.push(body);
    entries = entries.map((entry) =>
      body.all === true || body.seqs?.includes(entry.seq) ? { ...entry, read: true } : entry,
    );
    await route.fulfill({ json: { entries } });
  });
  await logIn(page);
  const visor = page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor");
  await expect(visor.locator(".nav-dot")).toBeVisible();
  // The bell of the home page shows the same dot (#761).
  const bell = await openHomeBell(page);
  await expect(bell).toHaveAccessibleName("Notifications: something new waits");
  await expect(bell.locator(".nav-dot")).toBeVisible();
  await bell.click();
  await page.getByRole("tab", { name: /^Updates/ }).click();
  const earlier = page.getByRole("region", { name: "Updates" });
  await expect(earlier).toContainText("Today");
  await expect(earlier.getByRole("button").first()).toContainText("Telegram works again.");
  await earlier.getByRole("button", { name: /Eva updated to 9\.9\.9/ }).click();
  await expect(earlier.getByRole("button", { name: /Eva updated/ }).locator(".unread-mark")).toHaveCount(0);
  await page.getByRole("button", { name: "Mark all as read" }).click();
  await expect(earlier.locator(".unread-mark")).toHaveCount(0);
  await expect(visor.locator(".nav-dot")).toHaveCount(0);
  expect(reads).toEqual([{ seqs: [1] }, { all: true }]);
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a tap on an update explains it; an open problem keeps its entries on the Problems tab (#599, #1315)", async ({
  page,
}) => {
  const at = new Date().toISOString();
  const entries = [
    { seq: 1, key: "template_alignment", level: "warn", message: "A vault file has a new version.", at, read: true },
    { seq: 2, key: "template_alignment", level: "resolved", message: "The vault files match again.", at, read: false },
    { seq: 3, key: "eva_work:lunch", level: "error", message: "Lunch failed.", at, read: true },
  ];
  await routeProblems(page, [{ key: "eva_work:lunch", level: "error", message: "Lunch failed." }]);
  await page.route("**/api/notifications", (route) => route.fulfill({ json: { entries } }));
  const reads: unknown[] = [];
  await page.route("**/api/notifications/read", async (route) => {
    reads.push(route.request().postDataJSON());
    await route.fulfill({ json: { entries: entries.map((entry) => ({ ...entry, read: true })) } });
  });
  await logIn(page);
  await openCenter(page);
  await page.getByRole("tab", { name: /^Updates/ }).click();
  const earlier = page.getByRole("region", { name: "Updates" });
  const solved = earlier.getByRole("button", { name: /The vault files match again/ });
  await expect(solved).toHaveAttribute("aria-expanded", "false");
  await solved.click();
  await expect(solved).toHaveAttribute("aria-expanded", "true");
  // The tap still marks the entry as read.
  await expect(solved.locator(".unread-mark")).toHaveCount(0);
  expect(reads).toEqual([{ seqs: [2] }]);
  const details = earlier.locator(".center-details");
  await expect(details).toContainText("Vault template");
  await expect(details).toContainText("standard files");
  await expect(details).toContainText("This problem is solved.");
  await expect(details.getByRole("listitem")).toHaveCount(2);
  // A second tap closes the details.
  await solved.click();
  await expect(details).toHaveCount(0);
  // The entries of an open problem stay with the problem, on the Problems tab (#1315).
  await expect(earlier).not.toContainText("Lunch failed.");
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a note conflict opens from the center, and the last pick closes it", async ({ page }) => {
  await routeProblems(page, [{ key: "vault_sync", level: "error", message: "Notes/plan.md has a conflict." }], {
    status: "conflict",
  });
  await page.route("**/api/vault/conflicts", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: { state: { status: "conflict" }, conflicts: [planConflict] } });
      return;
    }
    await page.unroute("**/api/status");
    await route.fulfill({
      json: {
        found: true,
        conflicts: [],
        state: { status: "ok", lastCommitAt: null, lastPushAt: null, lastError: null, withheldFiles: [] },
      },
    });
  });
  await logIn(page);
  await openCenter(page);
  await page.getByRole("region", { name: "Needs you" }).getByRole("button", { name: "Pick a version" }).click();
  const dialog = page.getByRole("dialog", { name: "Note conflicts" });
  await expect(dialog).toContainText("Eva kept both. Pick the one to keep.");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("region", { name: "Needs you" }).getByRole("button", { name: "Pick a version" }).click();
  await expect(dialog.getByText("- [ ] Buy coffee")).toBeVisible();
  await dialog.getByRole("button", { name: "Keep mine: Notes/plan.md" }).click();
  await expect(dialog).toHaveCount(0);
  // The demo still has setup steps, so the part stays, without the conflict.
  await expect(page.getByRole("region", { name: "Needs you" })).not.toContainText("Notes/plan.md has a conflict.");
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a failure that Settings fixes offers the way there", async ({ page }) => {
  await logIn(page);
  await page.route("**/api/sessions", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 500,
          json: { error: "The engine claude-code is not available.", code: "engine_failed" },
        })
      : route.continue(),
  );
  await sendFirstMessage(page, "A chat that fails to start");
  await expect(page.getByRole("alert")).toContainText("The engine claude-code is not available.");
  await page.getByRole("alert").getByRole("button", { name: "Open Settings" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  // An engine failure names no engine, so Settings opens its AI engines page (#799).
  await expect(page).toHaveURL(/#\/settings\/engines$/);
});

test("the notifications card offers a new try when it cannot check this device", async ({ page }) => {
  // The browser of a test says no to notifications, and then the card checks nothing.
  await page.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { get: () => "granted" });
    navigator.serviceWorker.getRegistration = () => Promise.reject(new Error("No worker."));
    Object.defineProperty(navigator.serviceWorker, "ready", { get: () => Promise.reject(new Error("No worker.")) });
  });
  await logIn(page);
  await page.goto("/#/settings/devices/notifications");
  const card = page.getByRole("region", { name: "Notifications on this device" });
  await expect(card.getByRole("alert")).toContainText("Eva could not check this device.");
  await expect(card.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(card.getByRole("progressbar")).toHaveCount(0);
});
