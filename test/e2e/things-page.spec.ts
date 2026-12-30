import { expect, test, type Page } from "@playwright/test";
import { chooseFileView, fileViews } from "./support/files.ts";
import { logIn } from "./support/login.ts";

/**
 * The three modes of a Thing in Files (#1570): the page to read, the form and the text. Each test runs on a computer
 * and on a phone, so a test that writes makes a Thing with the name of its project.
 */

const folder = "Projects/2025-03-02-1015-example-app";
const addressOf = (name: string): string => `/#/files/${folder}/${encodeURIComponent(name)}.thing.md`;

/** Makes a Thing as another page would, opens it, and gives its path. */
async function openNewThing(page: Page, name: string, form: Record<string, unknown> = {}): Promise<string> {
  const created = await page.request.post("/api/things/change", { data: { action: "create", name, folder, form } });
  expect(created.ok()).toBe(true);
  const { thing } = (await created.json()) as { thing: { path: string } };
  await page.goto(addressOf(name));
  await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
  return thing.path;
}

test.beforeEach(async ({ page }) => {
  await logIn(page);
});

test("a Thing opens as a page to read, with its fields in words and no input", async ({ page }) => {
  await page.goto(addressOf("Answer the beta testers"));
  const file = page.getByRole("region", { name: "File text" });
  await expect(file.getByRole("heading", { level: 2, name: "Answer the beta testers" })).toBeVisible();
  await expect(fileViews(page).getByRole("button")).toHaveText(["Formatted", "Form", "Raw"]);
  await expect(fileViews(page).getByRole("button", { name: "Formatted" })).toHaveAttribute("aria-pressed", "true");
  await expect(file.locator(".thing-state .pill").first()).toHaveText("Ready");

  const description = file.locator(".thing-description");
  await expect(description.locator("b")).toHaveText("beta group");
  await expect(description.getByRole("listitem")).toHaveCount(3);
  const fact = (label: string): ReturnType<Page["locator"]> =>
    file.locator(".thing-fact").filter({ has: page.locator("dt", { hasText: label }) });
  await expect(fact("When")).toContainText("From 3 Mar 2025, 09:00");
  await expect(fact("Repeats until")).toContainText("30 Jun 2099, 16:00");
  await expect(fact("Repeats until")).toContainText("years left");
  await expect(fact("Takes")).toContainText("15 min to 45 min");
  await expect(fact("Importance")).toContainText("Desirable");
  await expect(fact("How often")).toContainText("3 times each week, with a wait of 1 day after each time");
  await expect(file.getByRole("region", { name: "Needs" }).getByRole("listitem")).toHaveText([
    "At a computer",
    "Quiet room",
  ]);
  await expect(file.getByRole("region", { name: "Done 2 times" }).getByRole("listitem")).toHaveCount(2);
  await expect(file.locator("input, textarea, select")).toHaveCount(0);

  const first = file.getByRole("region", { name: "Done first" });
  await expect(first.locator(".pill")).toHaveText("Done for good");
  await first.getByRole("link", { name: "Set up the project" }).click();
  await expect(file.getByRole("heading", { level: 2, name: "Set up the project" })).toBeVisible();
});

test("a Thing with few fields says when it can be done, and leaves out the empty ones", async ({ page }) => {
  await page.goto(addressOf("Publish the release"));
  const file = page.getByRole("region", { name: "File text" });
  await expect(file.locator(".thing-fact dt")).toHaveText(["When", "Takes", "Importance", "How often"]);
  await expect(file.locator(".thing-fact").first()).toContainText("At any time");
  await expect(file.getByRole("status").filter({ hasText: "It waits for" })).toBeVisible();
  await expect(file.getByRole("region", { name: "Needs" })).toHaveCount(0);
});

test("the bar of a Thing keeps one row in a narrow column of a computer", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "phone");
  await page.goto(addressOf("Publish the release"));
  const bar = page.locator(".files-file-bar");
  await expect(bar).toBeVisible();
  const oneRow = (await bar.boundingBox())?.height ?? 0;
  for (const width of [1600, 1280, 1160, 1100, 1000, 800]) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(async () => (await bar.boundingBox())?.height, { message: String(width), timeout: 3000 })
      .toBe(oneRow);
  }
});

test("the page to read completes, rejects, deletes and restores a Thing", async ({ page }, testInfo) => {
  const name = `Paint the shelf ${testInfo.project.name}`;
  const reference = await openNewThing(page, name);
  const state = page.locator(".thing-state .pill").first();
  try {
    await page.getByRole("button", { name: "Reject" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Why not now?" })).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Complete" }).click();
    await expect(state).toHaveText("Done");
    await expect(page.getByRole("region", { name: "Done once" })).toBeVisible();
    await page.getByRole("button", { name: "Delete" }).click();
    await expect(state).toHaveText("Deleted");
    // The page of a deleted Thing still reads.
    await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
    await page.getByRole("button", { name: "Restore" }).click();
    await expect(state).toHaveText("Done");
    await expect(fileViews(page).getByRole("button", { name: "Formatted" })).toHaveAttribute("aria-pressed", "true");
  } finally {
    await page.request.post("/api/things/change", { data: { action: "delete", reference } });
  }
});

test("Form asks about unsaved changes before each other mode, and Edit", async ({ page }, testInfo) => {
  const name = `Sort the photos ${testInfo.project.name}`;
  const reference = await openNewThing(page, name);
  const description = page.getByRole("form", { name: "Fields of the Thing" }).getByLabel("Description");
  const question = page.getByRole("dialog");
  try {
    await chooseFileView(page, "Form");
    await description.fill("By **year**");
    await chooseFileView(page, "Formatted");
    await question.getByRole("button", { name: "Stay" }).click();
    await expect(description).toHaveValue("By **year**");
    await page.getByRole("region", { name: "File text" }).getByRole("button", { name: "Edit" }).click();
    await question.getByRole("button", { name: "Stay" }).click();

    await chooseFileView(page, "Formatted");
    await question.getByRole("button", { name: /^Discard/ }).click();
    await expect(page.locator(".thing-facts")).toBeVisible();
    await expect(page.locator(".thing-description")).toHaveCount(0);
    // The form starts again from the file.
    await chooseFileView(page, "Form");
    await expect(description).toHaveValue("");

    // The error of a failed save stays with the form (#1570).
    const nameField = page.getByRole("form", { name: "Fields of the Thing" }).getByLabel("Name");
    await nameField.fill("");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("A Thing needs a name.");
    await chooseFileView(page, "Formatted");
    await question.getByRole("button", { name: /^Discard/ }).click();
    await expect(page.locator(".thing-facts")).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await chooseFileView(page, "Form");

    await description.fill("By **year**");
    await chooseFileView(page, "Formatted");
    await question.getByRole("button", { name: /^Save/ }).click();
    await expect(page.locator(".thing-description b")).toHaveText("year");
  } finally {
    await page.request.post("/api/things/change", { data: { action: "delete", reference } });
  }
});

test("an action that fails after a change of mode shows its error in the new mode", async ({ page }, testInfo) => {
  const reference = await openNewThing(page, `Paint the fence ${testInfo.project.name}`);
  try {
    let answer = (): void => undefined;
    const waits = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route("**/api/things/change", async (route) => {
      await waits;
      await route.fulfill({ status: 500, json: { error: "internal", message: "The disk is full." } });
    });
    await page.getByRole("button", { name: "Complete", exact: true }).click();
    await chooseFileView(page, "Form");
    await expect(page.getByRole("form", { name: "Fields of the Thing" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Reject", exact: true })).toBeDisabled();
    answer();
    await expect(page.locator(".thing-state").getByRole("alert")).toBeVisible();
  } finally {
    await page.unroute("**/api/things/change");
    await page.request.post("/api/things/change", { data: { action: "delete", reference } });
  }
});

test("a new name in Form keeps the form open at the new path, and the next open reads", async ({ page }, testInfo) => {
  const name = `Wash the bike ${testInfo.project.name}`;
  const renamed = `Clean the bike ${testInfo.project.name}`;
  await openNewThing(page, name);
  try {
    await chooseFileView(page, "Form");
    const form = page.getByRole("form", { name: "Fields of the Thing" });
    await form.getByLabel("Name").fill(renamed);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(page).toHaveURL(new RegExp(`${encodeURIComponent(renamed)}\\.thing\\.md$`));
    await expect(form.getByLabel("Name")).toHaveValue(renamed);
    await page.goto(addressOf("Publish the release"));
    await expect(page.getByRole("heading", { level: 2, name: "Publish the release" })).toBeVisible();
    await page.goto(addressOf(renamed));
    await expect(page.getByRole("heading", { level: 2, name: renamed })).toBeVisible();
  } finally {
    const reference = `${folder}/${renamed}.thing.md`;
    await page.request.post("/api/things/change", { data: { action: "delete", reference } });
  }
});

test("the fields of a Thing wait while a save runs, so no typed text is lost", async ({ page }) => {
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/things/change*", async (route) => {
    await held;
    await route.fulfill({ status: 500, json: { error: "The demo saves nothing." } });
  });
  await page.goto("/#/things");
  await page
    .getByRole("link", { name: /release notes/ })
    .first()
    .click();
  await chooseFileView(page, "Form");
  const form = page.getByRole("form", { name: "Fields of the Thing" });
  await form.getByLabel("Description").fill("one");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByLabel("Description")).toBeDisabled();
  release();
  await expect(form.getByLabel("Description")).toBeEnabled();
  await expect(form.getByLabel("Description")).toHaveValue("one");
});
