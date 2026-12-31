import { expect, test, type Locator } from "@playwright/test";
import { style, tokenColour } from "./support/layout.ts";
import { logIn } from "./support/login.ts";
import { openSettings } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Settings: the progress list leads to each step's page, which keeps the last Test result", async ({ page }) => {
  await logIn(page);
  // The demo has no allowed device yet, so at least that step is left.
  const nav = page.getByRole("navigation", { name: "Main" });
  if (test.info().project.name === "desktop")
    await expect(nav.getByRole("button", { name: /^Settings/ })).toContainText("to set up");
  // On a phone, Settings has no tab: the visor's dot says that something waits (#566).
  else await expect(nav.getByRole("button", { name: /Something new waits/ })).toBeVisible();
  await openSettings(page);
  await expect(page.getByRole("region", { name: "Setup" })).toContainText("Finish setting up Eva");
  await openSettings(page, "Setup");
  const list = page.getByRole("region", { name: "Progress list" });
  await expect(list).toContainText("Your devices");
  await list.getByRole("button", { name: /Step \d+ Your devices/ }).click();
  await expect(page.getByRole("region", { name: "Allow a new device" })).toContainText("eva devices allow");
  await page.getByRole("button", { name: /Step \d+: Your vault/ }).click();
  await page.getByRole("button", { name: "Test Your vault" }).click();
  await expect(page.getByRole("region", { name: "Your vault" })).toContainText("Last test:");
  // Back goes up one level, to the list, which shows the result too.
  await page.goBack();
  await page.goBack();
  await expect(page.getByRole("region", { name: "Progress list" })).toContainText("Last test:");
});

test("Settings: a token saved on a step's page shows at once in that step", async ({ page }) => {
  await logIn(page);
  await page.request.delete("/api/secrets/githubToken");
  await openSettings(page, "Setup");
  await page
    .getByRole("region", { name: "Progress list" })
    .getByRole("button", { name: /GitHub/ })
    .click();
  const header = page.getByRole("region", { name: "GitHub", exact: true }).first();
  await expect(header).not.toContainText("The token is saved.");
  await page.getByLabel("GitHub token", { exact: true }).fill("ghp_e2e-progress-token");
  await page.getByRole("button", { name: "Save the GitHub token" }).click();
  await expect(header).toContainText("The token is saved.");
  await expect(page.getByText("Eva uses the changes after a restart.")).toBeVisible();
  await page.request.delete("/api/secrets/githubToken");
});

test("Settings: Restart Eva in the header names the running chats, then restarts and waits for Eva", async ({
  page,
}) => {
  const restarts: string[] = [];
  await page.route("**/api/restart", async (route) => {
    restarts.push(route.request().method());
    await route.fulfill({ status: 202, json: { restarting: true } });
  });
  await logIn(page);
  const created = (await (await page.request.post("/api/sessions", { data: { mode: "assistant" } })).json()) as {
    id: string;
  };
  await page.request.post(`/api/sessions/${created.id}/rename`, { data: { title: "Plan the trip" } });
  // The demo engine answers at once, so the page sees this chat as running only through a changed status.
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...status, busySessionIds: [created.id] } });
  });
  await openSettings(page, "Updates");
  await page.getByRole("banner").getByRole("button", { name: "Restart Eva" }).click();
  const question = page.getByRole("alertdialog", { name: "Restart Eva" });
  await expect(question).toContainText('"Plan the trip" is running. A restart stops it. Restart Eva now?');
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);
  expect(restarts).toEqual([]);
  await page.getByRole("banner").getByRole("button", { name: "Restart Eva" }).click();
  await page.getByRole("alertdialog", { name: "Restart Eva" }).getByRole("button", { name: "Yes, restart" }).click();
  await expect(page.getByText("Eva restarted.")).toBeVisible({ timeout: 10_000 });
  expect(restarts).toEqual(["POST"]);
  await page.request.delete(`/api/sessions/${created.id}`);
});

test("Settings: the setup ring counts the done steps, and a failed test has its own mark", async ({ page }) => {
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string; state: string; lastCheck: unknown }[] };
    const progress = setup.progress.map((step) =>
      step.key === "engine"
        ? { ...step, state: "done", lastCheck: { ok: false, detail: "The token expired.", at: "2026-01-01T00:00:00Z" } }
        : // The steps before the engine are done, so the failed engine is the first step to do.
          { ...step, state: step.state === "missing" ? "done" : step.state },
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  await logIn(page);
  await openSettings(page, "Setup");
  const list = page.getByRole("region", { name: "Progress list" });
  await expect(list.getByRole("img", { name: /^\d+ of \d+ steps done$/ })).toBeVisible();
  await expect(list).toContainText(/Setup: \d+ steps? left/);
  const engine = list.locator(".step-link").filter({ hasText: "An AI engine" });
  await expect(engine.locator(".status-icon")).toHaveAttribute("aria-label", "Failed");
  await expect(engine).toContainText("Last test: The token expired.");
  // A failed step needs the person, so it keeps the main action, and its page says why.
  await expect(engine).toContainText("Set up");
  await engine.click();
  const step = page.getByRole("region", { name: "An AI engine" });
  await expect(step).toContainText("The last test failed.");
  // The test waits until this test lets it go, so this test sees the progress bar of the wait.
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/checks/*", async (route) => {
    await released;
    await route.fulfill({ json: { ok: false, detail: "The token expired." } });
  });
  await step.getByRole("button", { name: "Test An AI engine" }).click();
  await expect(step.getByRole("progressbar", { name: "Testing An AI engine…" })).toBeVisible();
  release();
  await expect(step.getByRole("progressbar")).toHaveCount(0);
});

test("Settings: a step left is amber, and only a failed step is red (issue #208)", async ({ page }) => {
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string; state: string; lastCheck: unknown }[] };
    const progress = setup.progress.map((step) =>
      step.key === "engine"
        ? { ...step, state: "done", lastCheck: { ok: false, detail: "The token expired.", at: "2026-01-01T00:00:00Z" } }
        : step.key === "vault"
          ? { ...step, state: "missing", lastCheck: null }
          : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  const token = (name: string): Promise<string> => tokenColour(page, name);
  await logIn(page);
  await openSettings(page);
  const bad = await token("--bad");
  const badBackground = await token("--bad-bg");
  const hero = page.getByRole("region", { name: "Setup" });
  await expect(hero).toContainText("Finish setting up Eva");
  expect(await style(hero, "borderTopColor")).not.toBe(bad);
  expect(await style(hero, "backgroundImage")).toBe("none");
  const count = (section: string): Locator =>
    page.locator(".section-card", { hasText: section }).getByLabel(/to set up/);
  expect(await style(count("Vault and sync"), "backgroundColor")).toBe(await token("--warn"));
  // The engine step failed its test, so its section's count is red, as the step is.
  await expect(count("AI engines")).toHaveAttribute("aria-label", "1 to set up, 1 failed");
  expect(await style(count("AI engines"), "backgroundColor")).toBe(bad);

  await openSettings(page, "Setup");
  const list = page.getByRole("region", { name: "Progress list" });
  const failed = list.locator(".step-link").filter({ hasText: "An AI engine" });
  const left = list.locator(".step-link").filter({ hasText: "Your vault" });
  expect(await style(failed.locator(".status-icon"), "backgroundColor")).toBe(bad);
  await expect(left.locator(".status-icon")).toHaveAttribute("aria-label", "Needs you");
  expect(await style(left.locator(".status-icon"), "backgroundColor")).toBe(await token("--warn-bg"));
  expect(await style(left, "backgroundColor")).not.toBe(badBackground);
  // The status icon shows the state. A coloured stripe on one edge looks dated.
  expect(await style(left, "borderLeftWidth")).toBe("0px");
  await left.click();
  const header = page.locator(".step-header");
  expect(await style(header, "borderTopWidth")).toBe("0px");
  expect(await style(header.locator(".callout"), "backgroundColor")).toBe(await token("--warn-bg"));
  // The callout has the amber of a state, so the pill on it takes the panel fill to keep its shape.
  expect(await style(header.locator(".pill"), "backgroundColor")).toBe(await token("--panel"));
});

test("Setup: a person who does not use Telegram skips its step, which stays in the list and the search (#920, #930)", async ({
  page,
}) => {
  // The demo server is shared, so the page saves the choice to a fake, not to the demo config.
  let dismissed = false;
  const patches: unknown[] = [];
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    const patch = route.request().postDataJSON() as { telegram: { setupDismissed: boolean } };
    patches.push(patch);
    dismissed = patch.telegram.setupDismissed;
    await route.fulfill({ json: { saved: true, restartNeeded: false } });
  });
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string }[] };
    const progress = setup.progress.map((step) =>
      step.key === "telegram" && dismissed
        ? { ...step, state: "optional", skipped: true, detail: "Skipped: you do not use Telegram." }
        : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  await logIn(page);
  await page.goto("/#/settings/setup");
  const list = page.getByRole("region", { name: "Progress list" });
  const ring = list.getByRole("img", { name: /steps done$/ });
  const before = (await ring.getAttribute("aria-label")) ?? "";
  await expect(list.getByRole("button", { name: /Telegram/ })).toBeVisible();
  await page.goto("/#/settings/setup/telegram");
  await page.getByRole("button", { name: "I do not use Telegram" }).click();
  await expect(page).toHaveURL(/#\/settings\/setup$/);
  const row = list.getByRole("button", { name: /Telegram/ });
  await expect(row).toContainText("Skipped");
  // The skipped step still counts in the total, so the ring keeps its size.
  await expect(ring).toHaveAttribute("aria-label", before);
  expect(patches).toEqual([{ telegram: { setupDismissed: true } }]);
  // The search result leads to the step, not to "This setup step does not exist".
  await page.getByRole("searchbox", { name: /Search settings/ }).fill("telegram");
  await page.getByRole("button", { name: "Connect Telegram Setup" }).click();
  await expect(page.getByRole("region", { name: "Telegram" }).first()).toBeVisible();
  await expect(page.getByText("This setup step does not exist.")).toHaveCount(0);
  await page.getByRole("button", { name: "Do not skip this step" }).click();
  expect(patches).toEqual([{ telegram: { setupDismissed: true } }, { telegram: { setupDismissed: false } }]);
  await openSettings(page, "Connections");
  await expect(page.getByRole("region", { name: "Telegram", exact: true })).toBeVisible();
});

test("a return to the page shows what changed in the setup meanwhile, such as a paired Telegram bot", async ({
  page,
}) => {
  let paired = false;
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as Record<string, unknown>;
    const telegram = { paired, pairingCode: paired ? null : "EVA-1A2B3C4D" };
    await route.fulfill({ response, json: { ...setup, telegram } });
  });
  await logIn(page);
  await openSettings(page, "Connections");
  await expect(page.getByText(/Telegram is not paired yet/)).toBeVisible();
  paired = true;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText(/Telegram is not paired yet/)).toHaveCount(0);
});

test("the page of a setup step sees by itself that the step is done", async ({ page }) => {
  let done = false;
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string }[] };
    const progress = setup.progress.map((step) =>
      step.key === "remoteAccess" ? { ...step, state: done ? "done" : "missing", lastCheck: null } : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  await logIn(page);
  await page.goto("/#/settings/setup/remoteAccess");
  const header = page.locator(".step-header");
  await expect(header).toContainText("Eva sees each change by herself");
  done = true;
  await expect(header).not.toContainText("Eva sees each change by herself");
});

test("the test of one setup step does not show on the page of another step", async ({ page }) => {
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/checks/*", async (route) => {
    await held;
    await route.fulfill({ json: { ok: true, detail: "ok" } });
  });
  await logIn(page);
  await page.goto("/#/settings/setup/vault");
  const button = page.locator(".step-header button[aria-label^='Test ']");
  await button.click();
  await expect(button).toHaveAttribute("aria-busy", "true");
  await page.getByRole("button", { name: /^Step \d+: An AI engine$/ }).click();
  await expect(page.getByRole("button", { name: "Test An AI engine" })).toHaveAttribute("aria-busy", "false");
  release();
});

test("two quick changes of the Google services both stay", async ({ page }) => {
  let services = ["calendar", "drive", "contacts", "tasks"];
  const save = Promise.withResolvers<undefined>();
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() === "PUT") {
      await save.promise;
      ({ services } = (route.request().postDataJSON() as { google: { services: string[] } }).google);
      return route.fulfill({ json: { saved: true, restartNeeded: false } });
    }
    const response = await route.fetch();
    const settings = (await response.json()) as { config: { google: Record<string, unknown> } };
    settings.config.google = { ...settings.config.google, services, email: null };
    return route.fulfill({ response, json: settings });
  });
  await logIn(page);
  await openSettings(page, "Connections");
  const group = page.getByRole("group", { name: /Google services/ });
  const drive = group.getByRole("checkbox", { name: /Drive/ });
  // A click, not uncheck: the box shows the change only after the save.
  await drive.click();
  await expect(group.getByRole("checkbox", { name: /Tasks/ })).toBeDisabled();
  save.resolve(undefined);
  await group.getByRole("checkbox", { name: /Tasks/ }).click();
  await expect.poll(() => services).toEqual(["calendar", "contacts"]);
});

test("an unsaved change of a text action asks before the person leaves", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "Personalize");
  const card = page.getByRole("region", { name: "Message box menu" });
  await card.getByRole("button", { name: "Edit Polish" }).click();
  const prompt = card.getByRole("textbox", { name: "Prompt" });
  const before = await prompt.inputValue();
  await prompt.fill("A long prompt that the person typed");
  await page.evaluate(() => {
    window.location.hash = "#/settings/vault";
  });
  await page.getByRole("dialog", { name: "Unsaved changes" }).getByRole("button", { name: "Stay" }).click();
  await expect(prompt).toHaveValue("A long prompt that the person typed");
  await prompt.fill(before);
  await page.evaluate(() => {
    window.location.hash = "#/settings/vault";
  });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Vault and sync");
});
