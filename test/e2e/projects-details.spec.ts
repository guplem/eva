import { expect, test } from "@playwright/test";
import { logIn } from "./support/login.ts";
import { openSettings } from "./support/navigation.ts";
import { openExampleApp, openProjects, showEveryStatus } from "./support/projects.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Project details: change, clear and save the fields, then the whole AGENTS.md", async ({ page }) => {
  const run = test.info().project.name;
  await logIn(page);
  await openProjects(page);
  await showEveryStatus(page);
  await page.getByRole("button", { name: new RegExp(`Draft ${run}`) }).click();
  await page.getByRole("button", { name: "Details", exact: true }).click();
  await expect(page.getByRole("heading", { name: `Draft ${run} · Details` })).toBeVisible();
  await expect(page.getByText("Created May 1, 2025, 08:00")).toBeVisible();
  // The page uses the cards of Settings and Repository setup, so it looks like them.
  await expect(page.getByRole("region", { name: "Details" })).toHaveClass(/\bcard\b/);
  await expect(page.getByRole("region", { name: "Whole file" })).toHaveClass(/\bcard\b/);

  await page.getByLabel("Title").fill(`Renamed ${run}`);
  await page.getByLabel("Project status").selectOption("active");
  await page.getByRole("checkbox", { name: /In use/ }).check();
  await page.getByLabel("Add a tag").fill("ideas");
  await page.getByRole("button", { name: "Add the tag" }).click();
  await page.getByLabel("Add a repository").fill("https://github.com/example-owner/draft");
  const saveDetails = page.getByRole("button", { name: "Save details" });
  await saveDetails.click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  // The button itself confirms the save with a check, then goes back to its label.
  await expect(saveDetails).toHaveClass(/\bdone\b/);
  await expect(saveDetails.getByText("Saved", { exact: true })).toBeVisible();
  await expect(saveDetails).not.toHaveClass(/\bdone\b/, { timeout: 5000 });
  const file = page.getByLabel("AGENTS.md");
  // The migration wrote the new list of statuses, and the In use box writes its key after the status (#859).
  await expect(file).toHaveValue(/status: active # active, paused or closed\nin-use: true\n/);
  await expect(file).toHaveValue(/# Renamed/);

  if (run === "phone") {
    const heights = await page
      .locator("main button:visible, main select:visible, main input:visible")
      .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(36);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  }

  // The whole file waits while the form has a change, so a save cannot drop that change.
  await page.getByLabel("Title").fill(`Renamed ${run} again`);
  await expect(page.getByRole("button", { name: "Save the file" })).toBeDisabled();
  await expect(page.getByLabel("AGENTS.md")).toBeDisabled();
  await page.getByLabel("Title").fill(`Renamed ${run}`);
  await expect(page.getByRole("button", { name: "Save the file" })).toBeEnabled();

  await page.getByRole("button", { name: "Remove the tag ideas" }).click();
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  await expect(file).not.toHaveValue(/ideas/);

  // The whole file waits while the form has a change, and the form waits for the whole file.
  await file.fill(`${await file.inputValue()}\nDraft line.\n`);
  await expect(page.getByRole("button", { name: "Save details" })).toBeDisabled();
  // Load again would replace the change, so it asks first.
  await page.getByRole("button", { name: "Load again" }).click();
  await page
    .getByRole("dialog", { name: "Unsaved changes" })
    .getByRole("button", { name: "Discard and load again" })
    .click();
  await expect(file).not.toHaveValue(/Draft line/);

  // Another device saves meanwhile: this page's save is refused, and says so.
  const projectId = `2025-05-01-0800-${run}-draft`;
  await page.evaluate(async (id) => {
    const path = `/api/projects/${id}/file`;
    const { text, version } = (await (await fetch(path)).json()) as { text: string; version: string };
    await fetch(path, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version, text: `${text}\nFrom another device.\n` }),
    });
  }, projectId);
  await page.getByLabel("Title").fill(`Clash ${run}`);
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByRole("alert")).toContainText("The file changed since you opened it");
  await page.getByRole("button", { name: "Load again" }).click();
  await page
    .getByRole("dialog", { name: "Unsaved changes" })
    .getByRole("button", { name: "Discard and load again" })
    .click();
  await expect(file).toHaveValue(/From another device/);
  await expect(page.getByLabel("Title")).toHaveValue(`Renamed ${run}`);

  await file.fill(`${await file.inputValue()}\nMore notes.\n`);
  await page.getByRole("button", { name: "Save the file" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  // Back goes to the project page; on a phone, the list is one more step back.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  if (run === "phone") await page.getByRole("button", { name: "Back to the projects" }).click();
  await expect(page.getByRole("button", { name: new RegExp(`Renamed ${run}`) })).toBeVisible();
});

test("a page with unsaved changes asks to save or discard them before the person leaves", async ({ page }) => {
  const run = test.info().project.name;
  const dialog = page.getByRole("dialog", { name: "Unsaved changes" });
  const mainNav = page.getByRole("navigation", { name: "Main" });
  await logIn(page);
  await openExampleApp(page);
  await page.getByRole("button", { name: "Details", exact: true }).click();
  const title = page.getByLabel("Title");
  const details = /#\/projects\/2025-03-02-1015-example-app\/details$/;
  await expect(page).toHaveURL(details);
  await title.fill(`Unsaved ${run}`);
  await title.blur();

  // Back inside the page asks, and Stay keeps the change.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Stay" }).click();
  await expect(dialog).toBeHidden();
  await expect(title).toHaveValue(`Unsaved ${run}`);

  // The browser's back button asks too, and the address stays until the answer. Stay gives the focus back.
  await title.focus();
  await page.goBack();
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(details);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(title).toHaveValue(`Unsaved ${run}`);
  await expect(title).toBeFocused();
  await title.blur();

  // The main navigation asks too. Stay keeps one history entry for the page.
  await mainNav.getByRole("button", { name: /^Files/ }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Stay" }).click();
  await expect(page).toHaveURL(details);
  // So Back asks again, and Discard goes to the page before, with no save.
  await page.goBack();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Discard and leave" }).click();
  await expect(page).not.toHaveURL(details);
  await openExampleApp(page);
  await page.getByRole("button", { name: "Details", exact: true }).click();
  await expect(page.getByLabel("Title")).toHaveValue("Example app");

  // Save saves first, then leaves.
  await openSettings(page, "AI engines");
  const model = page.getByLabel("Smart model in pi");
  await model.fill("openai/e2e-model");
  await model.blur();
  // A search hides the section but keeps its typed values.
  await page.getByLabel("Search settings").fill("model");
  await page.getByLabel("Search settings").fill("");
  await expect(model).toHaveValue("openai/e2e-model");
  await mainNav.getByRole("button", { name: /^Files/ }).click();
  await dialog.getByRole("button", { name: "Save and leave" }).click();
  await expect(page).toHaveURL(/#\/files$/);
  await openSettings(page, "AI engines");
  await expect(model).toHaveValue("openai/e2e-model");
  await model.fill("");
  await page.getByRole("button", { name: "Save the models" }).click();
  await expect(page.getByRole("button", { name: "Save the models" })).toBeDisabled();
});

test("a dialog with typed text asks before it closes, and a create offers no save", async ({ page }) => {
  const question = page.getByRole("dialog", { name: "Unsaved changes" });
  await logIn(page);
  await openProjects(page);
  await page.getByRole("button", { name: "New project" }).click();
  const sheet = page.getByRole("dialog", { name: "New project" });
  await sheet.getByLabel("Name").fill("Half typed");

  // Create would make the project, so the question offers only Discard and Stay.
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toBeVisible();
  await expect(question.getByRole("heading")).toHaveText("Discard your changes?");
  await expect(question.getByRole("button", { name: /^Save/ })).toHaveCount(0);
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(sheet.getByLabel("Name")).toHaveValue("Half typed");

  // The back button closes the dialog first, so it asks about the dialog. Stay keeps it for the next Back.
  await page.goBack();
  await expect(question.getByRole("button", { name: "Discard and close" })).toBeVisible();
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(sheet.getByLabel("Name")).toHaveValue("Half typed");
  await page.goBack();
  await expect(question.getByRole("button", { name: "Discard and close" })).toBeVisible();
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(sheet.getByLabel("Name")).toHaveValue("Half typed");

  // Escape asks too, and closes only the question on top.
  await sheet.getByLabel("Name").press("Escape");
  await expect(question).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await sheet.getByLabel("Name").press("Escape");
  await question.getByRole("button", { name: "Discard and close" }).click();
  await expect(sheet).toHaveCount(0);

  // An empty form closes at once.
  await page.getByRole("button", { name: "New project" }).click();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(question).toHaveCount(0);
});
