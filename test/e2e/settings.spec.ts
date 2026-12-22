import { expect, test } from "@playwright/test";
import { logIn } from "./support/login.ts";
import { openSettings } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Settings: the rules for chat names save with Save and load again (issue 50)", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "Personalize");
  try {
    await page.getByLabel("Rules for chat names").fill("Lead every name with an emoji.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await page.reload();
    // The address keeps the page, so the reload opens Personalize again.
    await expect(page.getByLabel("Rules for chat names")).toHaveValue("Lead every name with an emoji.");
  } finally {
    // Rules would make every later first message start a model call, so later tests start without them.
    await page.evaluate(() =>
      fetch("/api/chat-names", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rules: "" }),
      }),
    );
  }
});

test("Settings: Eva's rules show formatted, save from the plain text, and restore the default after a backup", async ({
  page,
}) => {
  await logIn(page);
  await openSettings(page, "Personalize");
  const card = page.getByRole("region", { name: "Eva's rules" });
  await expect(card.getByRole("heading", { name: "You are Eva" })).toBeVisible();
  await expect(card).toContainText("A project chat never uses them");
  // The person's rules and the built-in rules each have their own frame, so the person sees where each ends.
  const own = card.getByRole("region", { name: "Your rules" });
  await expect(own.getByRole("heading", { name: "You are Eva" })).toBeVisible();
  await expect(own).not.toContainText("Eva's built-in rules");
  await expect(card.locator("details.rules-box.built-in")).toContainText("Eva's built-in rules");
  // The diff reads from the default to the person's rules: the demo keeps one line and drops the rest.
  const diff = card.locator("details.rules-diff");
  await diff.getByText("How your rules differ from the default").click();
  await expect(diff.locator(".diff .added")).toContainText("You are Eva");
  await expect(diff.locator(".diff .removed").first()).toContainText("Your rules for Eva");
  await expect(diff.locator(".diff .added .visually-hidden")).toHaveText("Added:");
  try {
    await card.getByRole("button", { name: "Edit" }).click();
    await card.getByLabel("Rules in Markdown").fill("# Be brief\n\nAnswer in one sentence.\n");
    await card.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "New chats with Eva use the new rules." })).toBeVisible();
    await expect(card.getByRole("heading", { name: "Be brief" })).toBeVisible();
    // The new rules share an empty line with the default. Its row keeps the mark column, so the text lines up.
    await expect(diff.locator(".diff .same .mark").first()).toBeAttached();

    await card.getByRole("button", { name: "Restore the default" }).click();
    const dialog = page.getByRole("dialog", { name: "Restore the default rules" });
    await expect(dialog.getByRole("checkbox")).toBeChecked();
    await dialog.getByRole("button", { name: "Save a backup and restore" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Your old rules are in .eva/assistant.backup-" }),
    ).toBeVisible();
    await expect(card.getByRole("heading", { name: "Behaviour" })).toBeVisible();
    await expect(diff).toContainText("Your rules are the same as the default.");
    await expect(diff.locator(".diff")).toHaveCount(0);
  } finally {
    // Later tests expect the demo vault's own rules.
    await page.evaluate(async () => {
      const current = (await (await fetch("/api/assistant-rules")).json()) as { version: string };
      await fetch("/api/assistant-rules", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: current.version, text: "# You are Eva\n" }),
      });
    });
  }
});

test("Settings: a token saves write-only, shows as saved, and can be removed", async ({ page }) => {
  await logIn(page);
  // A failed earlier run must not leave a token for this one.
  await page.request.delete("/api/secrets/githubToken");
  await openSettings(page, "Connections");
  const field = page.getByLabel("GitHub token", { exact: true });
  await expect(page.getByText("No GitHub token is saved.")).toBeVisible();
  await field.fill("ghp_e2e-example-token");
  await page.getByRole("button", { name: "Save the GitHub token" }).click();
  // A saved token is a done login: the card says so, and hides the steps and the field.
  const loggedIn = page.getByRole("group", { name: "GitHub login" });
  await expect(loggedIn).toContainText("You are logged in to GitHub.");
  await expect(field).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Log in with GitHub" })).toHaveCount(0);
  const notice = page.getByRole("status").filter({ hasText: "Restart Eva" });
  await expect(notice).toBeVisible();
  // The note asks for a restart. No chat runs, so one tap restarts Eva and asks nothing more.
  // The browser plays the restart, so the shared test server keeps running.
  let restarts = 0;
  await page.route("**/api/restart", async (route) => {
    restarts += 1;
    await route.fulfill({ status: 202, json: { restarting: true } });
  });
  await notice.getByRole("button", { name: "Restart Eva" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Eva restarted." })).toBeVisible();
  expect(restarts).toBe(1);
  await expect(page.getByRole("alertdialog", { name: "Restart Eva" })).toHaveCount(0);
  await page.reload();
  await expect(loggedIn).toContainText("You are logged in to GitHub.");
  expect(await page.content()).not.toContain("e2e-example-token");
  // Log in again shows the steps and the field, and Keep the current login hides them again.
  await loggedIn.getByRole("button", { name: "Log in again" }).click();
  await expect(page.getByText("A GitHub token is saved.")).toBeVisible();
  await page.getByRole("button", { name: "Keep the current login" }).click();
  // A new pasted token is a new login too, so the card shows as logged in again.
  await loggedIn.getByRole("button", { name: "Log in again" }).click();
  await field.fill("ghp_e2e-example-token");
  await page.getByRole("button", { name: "Save the GitHub token" }).click();
  await expect(loggedIn).toBeVisible();
  // Log out asks first, with a warning, and Cancel keeps the login.
  await loggedIn.getByRole("button", { name: "Log out of GitHub" }).click();
  const logOut = page.getByRole("dialog", { name: "Log out of GitHub" });
  await expect(logOut).toContainText("Eva removes the GitHub token from this machine.");
  await logOut.getByRole("button", { name: "Cancel" }).click();
  await expect(logOut).toHaveCount(0);
  await expect(loggedIn).toBeVisible();
  await loggedIn.getByRole("button", { name: "Log out of GitHub" }).click();
  await logOut.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Logged out of GitHub." })).toBeVisible();
  await expect(page.getByText("No GitHub token is saved.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Log in with GitHub" })).toBeVisible();
});

test("Settings: search finds a setting and opens its page", async ({ page }) => {
  await logIn(page);
  await openSettings(page);
  await page.getByLabel("Search settings").fill("dark theme");
  const results = page.getByRole("list", { name: "Search results" });
  await expect(results.getByRole("button")).toHaveCount(1);
  await results.getByRole("button", { name: /Appearance/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Personalize");
  await expect(page.getByLabel("Theme")).toBeVisible();
  // A result for the page that is open fires no address change, but still closes the search.
  await page.getByLabel("Search settings").fill("dark theme");
  await results.getByRole("button", { name: /Appearance/ }).click();
  await expect(results).toHaveCount(0);
  await expect(page.getByLabel("Theme")).toBeVisible();
  await page.getByLabel("Search settings").fill("banana");
  await expect(page.getByText("No setting matches “banana”.")).toBeVisible();
});

test("Settings: each page lists its cards, and an entry opens its card (issue 820)", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "Personalize");
  // One list shows: in the side list on a computer, at the top of the page on a phone.
  const index = page.getByRole("list", { name: "On this page" });
  await expect(index).toHaveCount(1);
  await expect(index.getByRole("button", { name: "Appearance" })).toHaveAttribute("aria-current", "location");
  await index.getByRole("button", { name: "Sounds and vibration" }).click();
  await expect(page).toHaveURL(/#\/settings\/personalize\/sounds$/);
  await expect(page.getByRole("region", { name: "Sounds and vibration" })).toBeInViewport();
  await expect(index.getByRole("button", { name: "Sounds and vibration" })).toHaveAttribute("aria-current", "location");
  // A page of its own, such as a setup step, has no list.
  await page.goto("/#/settings/setup/engine");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Setup");
  await expect(page.getByRole("list", { name: "On this page" })).toHaveCount(0);
});

test("Settings: a link to a card that loads its own data scrolls to it once it shows (issue 1002)", async ({
  page,
}) => {
  await logIn(page);
  // Chat names shows only after its rules load, after the first scroll of the page.
  await page.goto("/#/settings/personalize/chat-names");
  const card = page.getByRole("region", { name: "Chat names" });
  await expect(card).toHaveClass(/\bflash\b/);
  await expect(card).toBeInViewport();
});

test("Settings: a search result stays at its card while a card above it loads (issue 720)", async ({ page }) => {
  await logIn(page);
  // Eva's rules fill their card after the page opens, above the message box menu.
  let releaseRules = (): void => undefined;
  const rulesWait = new Promise<void>((resolve) => (releaseRules = resolve));
  await page.route("**/api/assistant-rules", async (route) => {
    const response = await route.fetch();
    await rulesWait;
    await route.fulfill({ response });
  });
  await openSettings(page);
  await page.getByLabel("Search settings").fill("message box menu");
  await page
    .getByRole("list", { name: "Search results" })
    .getByRole("button", { name: /Message box menu/ })
    .click();
  /** The distance from the top of the scroll box to the top of the card. */
  const cardOffset = (): Promise<number> =>
    page.evaluate(() => {
      const box = document.querySelector(".settings-content");
      const card = document.getElementById("setting-composer-menu");
      if (box === null || card === null) return Number.NaN;
      return card.getBoundingClientRect().top - box.getBoundingClientRect().top;
    });
  await expect.poll(cardOffset).toBeLessThan(60);
  releaseRules();
  await expect(page.getByRole("region", { name: "Eva's rules" })).not.toContainText("Reading your rules");
  await expect.poll(cardOffset).toBeLessThan(60);
  // The person's own scroll wins over the hold.
  await page.locator(".settings-content").hover();
  await page.mouse.wheel(0, -400);
  await expect.poll(cardOffset).toBeGreaterThan(300);
  // A save reloads the settings. The view stays where the person left it, and does not go back to the card.
  const save = page.locator(".save-bar").getByRole("button", { name: "Save", exact: true });
  await save.scrollIntoViewIfNeeded();
  const left = await cardOffset();
  const reload = page.waitForResponse(
    (response) => response.request().method() === "GET" && new URL(response.url()).pathname === "/api/settings",
  );
  await save.click();
  await reload;
  await page.waitForTimeout(300);
  expect(Math.abs((await cardOffset()) - left)).toBeLessThan(2);
});

test("Settings: Development links to a GitHub report and opens the design reference", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "Development");
  const report = page.getByRole("link", { name: "Report a bug" });
  await expect(report).toHaveAttribute("href", /^https:\/\/github\.com\/guplem\/eva\/issues\/new\?/);
  // The status loads after the settings, so the version reaches the link a moment later.
  await expect
    .poll(async () => new URL((await report.getAttribute("href")) ?? "").searchParams.get("body"))
    .toMatch(/Eva version: \d/);
  await page.getByRole("button", { name: "Open the design reference" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Design reference");
  await expect(page.getByRole("region", { name: "Colours" })).toContainText("--accent");
  await expect(page.getByRole("region", { name: "Components" })).toContainText(".pill");
  await expect(page.getByRole("list", { name: "Layers" })).toContainText("src/core");
  // Only the panel scrolls. A hidden label deep in the panel must not make the whole page taller.
  expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBe(0);
  // The theme switch on the page changes the colours of every sample.
  await page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Development");
});

test("the Settings home page lists where each setting lives, and a row opens its card (issue 310)", async ({
  page,
}) => {
  await logIn(page);
  await openSettings(page);
  await page.getByRole("button", { name: "See where each setting lives" }).click();
  const dialog = page.getByRole("dialog", { name: "Where each setting lives" });
  for (const heading of ["In your vault", "On this machine only", "In this browser only"]) {
    await expect(dialog.getByRole("heading", { name: new RegExp(heading) })).toBeVisible();
  }
  // A setting with no page is a row of text that says how to change it, not a button.
  await expect(dialog.getByText("eva settings set voice.language")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Voice note language/ })).toHaveCount(0);
  await dialog.getByRole("button", { name: /Appearance/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Personalize");
  expect(new URL(page.url()).hash).toBe("#/settings/personalize/appearance");
});
