import { expect, test, type Page } from "@playwright/test";
import { logIn } from "./support/login.ts";
import { openEvaWork, openList, openSettings } from "./support/navigation.ts";
import { projectsButton } from "./support/projects.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the page brings its own fonts, so it needs no other server", async ({ page, baseURL }) => {
  await page.route("**/*", (route) =>
    route
      .request()
      .url()
      .startsWith(baseURL ?? "")
      ? route.continue()
      : route.abort(),
  );
  await page.goto("/");
  // `document.fonts.check` is also true when no face matches, so the test reads each face's status.
  const loaded = await page.evaluate(async () => {
    await Promise.all(
      ["500 14px Quicksand", "400 14px 'IBM Plex Mono'", "500 14px 'IBM Plex Mono'"].map((font) =>
        document.fonts.load(font),
      ),
    );
    return [...document.fonts]
      .filter((face) => face.status === "loaded")
      .map((face) => `${face.family.replaceAll('"', "")} ${face.weight}`);
  });
  expect(loaded).toEqual(expect.arrayContaining(["Quicksand 300 700", "IBM Plex Mono 400", "IBM Plex Mono 500"]));
  await expect(page.locator("html")).toHaveCSS("font-family", /^Quicksand/);
});

// Emoji and symbol marks look different on each system and ignore the theme colours (#164).
const symbolMark = /[\p{Extended_Pictographic}\u2190-\u21ff\u2300-\u23ff\u2460-\u27bf\u2b00-\u2bff]/u;

async function expectNoSymbolMarks(page: Page): Promise<void> {
  expect(await page.locator("body").innerText()).not.toMatch(symbolMark);
}

test("each page shows line icons, never an emoji or a symbol mark", async ({ page }) => {
  await logIn(page);
  await openList(page);
  await expect(page.getByRole("button", { name: "Cases" }).locator("svg.icon")).toBeVisible();
  await expectNoSymbolMarks(page);
  await openEvaWork(page);
  await expect(page.getByRole("heading", { level: 1, name: "Eva's work" })).toBeVisible();
  await expectNoSymbolMarks(page);
  await page.getByRole("button", { name: projectsButton }).click();
  await expect(page.getByRole("button", { name: projectsButton })).toHaveAttribute("aria-current", "page");
  await expectNoSymbolMarks(page);
  await openSettings(page, "Setup");
  await expect(page.getByRole("region", { name: "Progress list" })).toBeVisible();
  await expectNoSymbolMarks(page);
  await openSettings(page, "Vault and sync");
  const vaultRow = page.locator(".check-row", { hasText: "Vault repository" });
  await vaultRow.getByRole("button", { name: "Test" }).click();
  await expect(vaultRow.getByRole("img", { name: "Passed" })).toBeVisible();
  await expectNoSymbolMarks(page);
});
