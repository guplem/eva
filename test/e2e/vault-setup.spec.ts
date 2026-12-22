import { expect, test } from "@playwright/test";
import { logIn, vaultPassword } from "./support/login.ts";
import { openSettings } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Settings: the vault Test button checks the remote, and Log out ends the session", async ({ page }) => {
  // The check waits until the test lets it go, so the test sees the wait.
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/checks/*", async (route) => {
    await released;
    await route.continue();
  });
  await logIn(page);
  await openSettings(page, "Vault and sync");
  const vaultRow = page.locator(".check-row", { hasText: "Vault repository" });
  await vaultRow.getByRole("button", { name: "Test" }).click();
  await expect(vaultRow.getByRole("progressbar", { name: "Testing the vault repository…" })).toBeVisible();
  release();
  await expect(vaultRow.getByRole("img", { name: "Passed" })).toBeVisible();
  await expect(vaultRow.getByRole("progressbar")).toHaveCount(0);
  // Log out sits on the Browsers card, because it ends only this browser's login.
  await openSettings(page, "Devices");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Log out of this browser" }).click();
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
});

test("Settings: the vault step lists the repositories and clones the picked one, with no terminal", async ({
  page,
}) => {
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string }[] };
    const progress = setup.progress.map((step) =>
      step.key === "vault" ? { ...step, state: "missing", detail: "No vault yet." } : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  await page.route("**/api/settings", async (route) => {
    const response = await route.fetch();
    const settings = (await response.json()) as { secretsSet: Record<string, boolean> };
    await route.fulfill({ response, json: { ...settings, secretsSet: { ...settings.secretsSet, githubToken: true } } });
  });
  await page.route("**/api/vault/repositories", (route) =>
    route.fulfill({
      // Pushed most recently first, so the vault is not first on GitHub.
      json: [
        { fullName: "you/example-app", cloneUrl: "https://github.com/you/example-app.git", private: false },
        { fullName: "you/vault", cloneUrl: "https://github.com/you/vault.git", private: true },
      ],
    }),
  );
  const cloned: unknown[] = [];
  await page.route("**/api/vault/clone", async (route) => {
    cloned.push(route.request().postDataJSON());
    await route.fulfill({
      json: { folder: "/eva-home/vault", repository: "https://github.com/you/vault.git", problem: null },
    });
  });
  await logIn(page);
  await openSettings(page, "Setup");
  await page
    .getByRole("region", { name: "Progress list" })
    .getByRole("button", { name: /Step \d+ Your vault/ })
    .click();
  // The page asks for one path first and shows only its form.
  await expect(page.getByRole("button", { name: "I have a vault on GitHub" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Create a new vault" })).toHaveCount(0);
  // The repository with the default name comes first, and the step picks it already.
  const repositories = page.getByRole("radiogroup", { name: "Your repositories" }).getByRole("radio");
  await expect(repositories).toHaveCount(2);
  await expect(repositories.first()).toHaveAccessibleName(/you\/vault/);
  await expect(repositories.first()).toBeChecked();
  // A search shows only the matching repositories.
  const search = page.getByLabel("Your vault's repository");
  await search.fill("EXAMPLE");
  await expect(repositories).toHaveCount(1);
  await expect(repositories.first()).toHaveAccessibleName(/you\/example-app/);
  await search.fill("vault");
  await expect(repositories).toHaveCount(1);
  await expect(repositories.first()).toBeChecked();
  const clone = page.getByRole("button", { name: "Use this vault" });
  await clone.click();
  await expect(page.getByText("Cloned the vault into /eva-home/vault.")).toBeVisible();
  expect(cloned).toEqual([{ repository: "https://github.com/you/vault.git" }]);
  // The other path stays off after a clone, so a second click never starts a second vault.
  await page.getByRole("button", { name: "Start a new vault" }).click();
  // The other path is hidden, not closed, so its typed answers stay.
  await expect(page.getByLabel("Your vault's repository")).toBeHidden();
  await expect(page.getByRole("button", { name: "Create a new vault" })).toBeDisabled();
});

test("Settings: a new vault asks for its password twice before Eva creates it (#707)", async ({ page }) => {
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string }[] };
    const progress = setup.progress.map((step) =>
      step.key === "vault" ? { ...step, state: "missing", detail: "No vault yet." } : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  const created: { password?: string }[] = [];
  await page.route("**/api/vault/create", async (route) => {
    created.push(route.request().postDataJSON() as { password?: string });
    await route.fulfill({ json: { folder: "/eva-home/vault", repository: null, problem: null } });
  });
  await logIn(page);
  await openSettings(page, "Setup");
  await page
    .getByRole("region", { name: "Progress list" })
    .getByRole("button", { name: /Step \d+ Your vault/ })
    .click();
  await page.getByRole("button", { name: "Start a new vault" }).click();
  await page.getByLabel("A vault password").fill(vaultPassword);
  await page.getByLabel("The same password again").fill("not the same password");
  await page.getByRole("button", { name: "Create a new vault" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "The two passwords are not the same." })).toBeVisible();
  expect(created).toEqual([]);
  await page.getByLabel("The same password again").fill(vaultPassword);
  await page.getByRole("button", { name: "Create a new vault" }).click();
  await expect.poll(() => created.map((answers) => answers.password)).toEqual([vaultPassword]);
});

test("Settings: a token saved in the vault step lists the repositories at once", async ({ page }) => {
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string }[] };
    const progress = setup.progress.map((step) =>
      step.key === "vault" ? { ...step, state: "missing", detail: "No vault yet." } : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  await page.route("**/api/vault/repositories", (route) =>
    route.fulfill({ json: [{ fullName: "you/vault", cloneUrl: "https://github.com/you/vault.git", private: true }] }),
  );
  await logIn(page);
  await openSettings(page, "Setup");
  await page
    .getByRole("region", { name: "Progress list" })
    .getByRole("button", { name: /Step \d+ Your vault/ })
    .click();
  await expect(page.getByRole("button", { name: "Log in with GitHub" })).toBeVisible();
  await page.getByRole("button", { name: "Paste a token instead" }).click();
  await expect(page.getByRole("button", { name: "Open the GitHub step" })).toBeVisible();
  await page.getByLabel("GitHub token", { exact: true }).fill("ghp_e2e-vault-step-token");
  await page.getByRole("button", { name: "Save the GitHub token" }).click();
  await expect(page.getByRole("radio", { name: /you\/vault/ })).toBeChecked();
  await page.getByRole("button", { name: "Start a new vault" }).click();
  await expect(page.getByLabel("Name of the new private repository")).toHaveValue("vault");
  await page.request.delete("/api/secrets/githubToken");
});

test("Settings: a vault step that cannot list the repositories leads to the GitHub step", async ({ page }) => {
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string }[] };
    const progress = setup.progress.map((step) =>
      step.key === "vault" ? { ...step, state: "missing", detail: "No vault yet." } : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  await page.route("**/api/settings", async (route) => {
    const response = await route.fetch();
    const settings = (await response.json()) as { secretsSet: Record<string, boolean> };
    await route.fulfill({ response, json: { ...settings, secretsSet: { ...settings.secretsSet, githubToken: true } } });
  });
  await page.route("**/api/vault/repositories", (route) =>
    route.fulfill({
      status: 409,
      json: { error: "GitHub refused the request (HTTP 401): Bad credentials", code: "github_failed" },
    }),
  );
  await logIn(page);
  await openSettings(page, "Setup");
  await page
    .getByRole("region", { name: "Progress list" })
    .getByRole("button", { name: /Step \d+ Your vault/ })
    .click();
  await expect(page.getByText("Bad credentials")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await page.getByRole("button", { name: "Open the GitHub step" }).click();
  await expect(page.getByRole("region", { name: "GitHub", exact: true }).first()).toBeVisible();
});
