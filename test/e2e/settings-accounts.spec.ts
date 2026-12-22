import { expect, test, type Page } from "@playwright/test";
import { logIn } from "./support/login.ts";
import { openSettings } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Settings: the GitHub step logs in with a code, with no token to make (#243)", async ({ page }) => {
  let finishes = 0;
  await page.route("**/api/github/login", (route) =>
    route.fulfill({ json: { code: "WXYZ-1234", url: "https://github.com/login/device" } }),
  );
  // GitHub answers after the person types the code: the page shows the code while it waits.
  let allow: () => void = () => undefined;
  const allowed = new Promise<void>((resolve) => {
    allow = resolve;
  });
  await page.route("**/api/github/login/finish", async (route) => {
    finishes += 1;
    // A phone cuts the first long request when the browser goes to the background.
    if (finishes === 1) return route.abort("connectionreset");
    await allowed;
    await route.fulfill({ json: { restartNeeded: true } });
  });
  await logIn(page);
  await openSettings(page, "Setup");
  await page
    .getByRole("region", { name: "Progress list" })
    .getByRole("button", { name: /GitHub/ })
    .click();
  await expect(page.getByText("read and write all your GitHub repositories")).toBeVisible();
  // The hand-made token waits behind a link, and the login comes first.
  await expect(page.getByRole("link", { name: "GitHub's new token page" })).toHaveCount(0);
  await page.getByRole("button", { name: "Log in with GitHub" }).click();
  await expect(page.getByText("WXYZ-1234")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open GitHub's page" })).toHaveAttribute(
    "href",
    "https://github.com/login/device",
  );
  await expect(page.getByRole("status").filter({ hasText: "Eva waits for GitHub" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Log in with GitHub" })).toBeDisabled();
  // The page asks again after the lost answer, and keeps the code meanwhile.
  await expect.poll(() => finishes).toBe(2);
  await expect(page.getByText("WXYZ-1234")).toBeVisible();
  allow();
  await expect(page.getByRole("status").filter({ hasText: "Logged in to GitHub" })).toBeVisible();
  await expect(page.getByText("WXYZ-1234")).toHaveCount(0);
  expect(finishes).toBe(2);
  await page.getByRole("button", { name: "Paste a token instead" }).click();
  await expect(page.getByRole("link", { name: "GitHub's new token page" })).toBeVisible();
});

test("Settings: a GitHub token without the agents' login needs the person (#244)", async ({ page }) => {
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string }[] };
    const progress = setup.progress.map((step) =>
      step.key === "github"
        ? {
            ...step,
            state: "missing",
            detail: "The token is saved, but your agents cannot push their work yet. Press Log in with GitHub again.",
          }
        : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  await logIn(page);
  await openSettings(page, "Connections");
  const card = page.getByRole("region", { name: "GitHub", exact: true });
  await expect(card.getByText("Needs you", { exact: true })).toBeVisible();
  // The step page hides the step detail of a step to do, so the card says what to do.
  await expect(card).toContainText("Your agents cannot push their work yet. Press Log in with GitHub.");
  await expect(card).toContainText("The agents use it to push their work");
});

test("Settings: a GitHub login that fails says why, and the button works again", async ({ page }) => {
  await page.route("**/api/github/login", (route) =>
    route.fulfill({ json: { code: "WXYZ-1234", url: "https://github.com/login/device" } }),
  );
  await page.route("**/api/github/login/finish", (route) =>
    route.fulfill({ status: 409, json: { error: "The GitHub login code expired.", code: "github_failed" } }),
  );
  await logIn(page);
  await openSettings(page, "Connections");
  await page.getByRole("button", { name: "Log in with GitHub" }).click();
  await expect(page.getByText("The GitHub login code expired.")).toBeVisible();
  await expect(page.getByText("WXYZ-1234")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Log in with GitHub" })).toBeEnabled();
});

test("Settings: Google sets up from the page, with a pasted login and a Test", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "Connections");
  await openGoogleSteps(page);
  await expect(page.getByRole("link", { name: "Google Calendar API" })).toBeVisible();
  for (const [label, value] of [
    ["Google client id", "123456789012-clientid.apps.googleusercontent.com"],
    ["Google client secret", "GOCSPX-e2e-client-secret-value"],
  ] as const) {
    await page.getByLabel(label, { exact: true }).fill(value);
    await page.getByRole("button", { name: `Save the ${label}` }).click();
    await expect(page.getByText(`A ${label} is saved.`)).toBeVisible();
  }
  await page.getByRole("button", { name: "Start the Google login" }).click();
  const consent = (await page.getByRole("link", { name: "Open Google's page" }).getAttribute("href")) ?? "";
  // The fake Google allows at once: the browser lands on the address that does not load.
  const state = new URL(consent).searchParams.get("state") ?? "";
  await page
    .getByLabel("The address after the Google login")
    .fill(`http://127.0.0.1/eva-google-login?state=${state}&code=e2e-code&scope=openid`);
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Logged in to Google as person@example.com." }),
  ).toBeVisible();
  // A done login hides its steps: the card shows the account instead.
  await expect(page.getByRole("group", { name: "Google login" })).toContainText("person@example.com");
  const googleRow = page.locator(".check-row", { hasText: "Test Google" });
  await googleRow.getByRole("button", { name: "Test" }).click();
  await expect(googleRow.getByRole("img", { name: "Passed" })).toBeVisible();
  await expect(googleRow).toContainText("Eva can read Calendar, Drive, Contacts and Tasks of person@example.com.");
});

/** An earlier test may leave a Google login, which hides the setup steps behind Log in again. */
async function openGoogleSteps(page: Page): Promise<void> {
  await expect(page.locator(".check-row", { hasText: "Test Google" })).toBeVisible();
  const again = page.getByRole("group", { name: "Google login" }).getByRole("button", { name: "Log in again" });
  if (await again.isVisible()) await again.click();
}

test("Settings: Google access takes a preset, or a level for each service", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "Connections");
  await openGoogleSteps(page);
  const access = page.getByRole("combobox", { name: /^Google access/ });
  await expect(access).toHaveValue("read");
  await expect(page.getByRole("combobox", { name: /^Contacts/ })).toHaveCount(0);
  await access.selectOption("custom");
  const contacts = page.getByRole("combobox", { name: /^Contacts/ });
  await expect(contacts).toHaveValue("readonly");
  // Gmail is off in the demo, so it has no select.
  await expect(page.getByRole("combobox", { name: /^Gmail/ })).toHaveCount(0);
  await contacts.selectOption("full");
  await expect(page.getByRole("status").filter({ hasText: "Log in to Google again" })).toBeVisible();
  await page.reload();
  await openGoogleSteps(page);
  // The levels match no preset, so the page shows "Custom" after a reload too.
  await expect(access).toHaveValue("custom");
  await expect(contacts).toHaveValue("full");
  await access.selectOption("lists");
  await expect(page.getByRole("combobox", { name: /^Contacts/ })).toHaveCount(0);
  // The next tests log in with read-only access.
  await access.selectOption("read");
  await expect(access).toHaveValue("read");
});

test("Settings: a saved GitHub token whose last test failed keeps the login steps", async ({ page }) => {
  await page.route("**/api/settings", async (route) => {
    const response = await route.fetch();
    const settings = (await response.json()) as { secretsSet: Record<string, boolean> };
    await route.fulfill({ response, json: { ...settings, secretsSet: { ...settings.secretsSet, githubToken: true } } });
  });
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string; state: string; lastCheck: unknown }[] };
    const progress = setup.progress.map((step) =>
      step.key === "github"
        ? { ...step, state: "done", lastCheck: { ok: false, detail: "Bad credentials.", at: "2026-01-01T00:00:00Z" } }
        : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  await logIn(page);
  await openSettings(page, "Connections");
  const card = page.getByRole("region", { name: "GitHub", exact: true });
  // A revoked token is no done login: the fix is a new login, so its button stays in sight.
  await expect(card).toContainText("The last test of the GitHub token failed.");
  await expect(card.getByRole("button", { name: "Log in with GitHub" })).toBeVisible();
  await expect(card.getByRole("group", { name: "GitHub login" })).toHaveCount(0);
});

test("Settings: a Google login shows its account, and logs out after a warning", async ({ page }) => {
  let email: string | null = "person@example.com";
  await page.route("**/api/settings", async (route) => {
    const response = await route.fetch();
    const settings = (await response.json()) as { config: { google: Record<string, unknown> } };
    await route.fulfill({
      response,
      json: { ...settings, config: { ...settings.config, google: { ...settings.config.google, email } } },
    });
  });
  const logOuts: string[] = [];
  await page.route("**/api/google/login", async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    logOuts.push("DELETE");
    email = null;
    await route.fulfill({ json: { restartNeeded: true } });
  });
  await logIn(page);
  await openSettings(page, "Connections");
  const card = page.getByRole("region", { name: "Google", exact: true });
  const loggedIn = card.getByRole("group", { name: "Google login" });
  await expect(loggedIn).toContainText("You are logged in to Google as person@example.com.");
  // The setup steps wait behind Log in again, which also holds the access choice.
  await expect(card.getByRole("button", { name: "Start the Google login" })).toHaveCount(0);
  await loggedIn.getByRole("button", { name: "Log in again" }).click();
  await expect(card.getByRole("button", { name: "Start the Google login" })).toBeVisible();
  await expect(card.getByLabel("Google access")).toBeVisible();
  await card.getByRole("button", { name: "Keep the current login" }).click();
  await loggedIn.getByRole("button", { name: "Log out of Google" }).click();
  const question = page.getByRole("dialog", { name: "Log out of Google" });
  await expect(question).toContainText("The OAuth client stays");
  await question.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Logged out of Google." })).toBeVisible();
  await expect(card.getByRole("button", { name: "Start the Google login" })).toBeVisible();
  expect(logOuts).toEqual(["DELETE"]);
});

test("Settings: a paired Telegram bot shows as connected, and disconnects after a warning", async ({ page }) => {
  let saved = true;
  await page.route("**/api/settings", async (route) => {
    const response = await route.fetch();
    const settings = (await response.json()) as { secretsSet: Record<string, boolean> };
    await route.fulfill({
      response,
      json: { ...settings, secretsSet: { ...settings.secretsSet, telegramBotToken: saved } },
    });
  });
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string }[] };
    const progress = setup.progress.map((step) => (step.key === "telegram" ? { ...step, state: "done" } : step));
    await route.fulfill({ response, json: { ...setup, progress, telegram: { paired: true, pairingCode: null } } });
  });
  await page.route("**/api/secrets/telegramBotToken", async (route) => {
    saved = false;
    await route.fulfill({ json: { restartNeeded: false } });
  });
  await logIn(page);
  await openSettings(page, "Connections");
  const card = page.getByRole("region", { name: "Telegram", exact: true });
  const connected = card.getByRole("group", { name: "Telegram login" });
  await expect(connected).toContainText("Your Telegram bot is paired with your chat.");
  await expect(card.getByLabel("Telegram bot token", { exact: true })).toHaveCount(0);
  await connected.getByRole("button", { name: "Set up again" }).click();
  await expect(card.getByLabel("Telegram bot token", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Keep the current bot" }).click();
  await connected.getByRole("button", { name: "Disconnect Telegram" }).click();
  const question = page.getByRole("dialog", { name: "Disconnect Telegram" });
  await expect(question).toContainText("Your bot stops answering");
  await question.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Disconnected Telegram." })).toBeVisible();
  await expect(card.getByLabel("Telegram bot token", { exact: true })).toBeVisible();
});
