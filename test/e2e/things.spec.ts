import { expect, test, type Locator, type Page } from "@playwright/test";
import { chooseFileView } from "./support/files.ts";
import { logIn } from "./support/login.ts";

/**
 * The Things of the web app (#1412): the card of a project and of a case, and the Thing view in Files. The demo
 * vault (`serve-demo.ts`) holds the Things. Each test runs on a computer and on a phone, so a test that writes
 * makes a Thing with the name of its project.
 */

const project = "#/projects/2025-03-02-1015-example-app";

/**
 * Checks the text of the open file in the Raw view, then goes back to the form. Files reads the file again after
 * each change, so the check waits for the new text.
 */
async function expectRaw(page: Page, texts: readonly string[], absent: readonly string[] = []): Promise<void> {
  await chooseFileView(page, "Raw");
  const raw = page.locator(".files-text").first();
  await expect(raw).toBeVisible();
  for (const text of texts) await expect(raw).toContainText(text);
  for (const text of absent) await expect(raw).not.toContainText(text);
  await chooseFileView(page, "Form");
}

test.beforeEach(async ({ page }) => {
  await logIn(page);
});

test("a project lists its open Things, says why one is blocked, and shows the completed ones on request", async ({
  page,
}) => {
  await page.goto(`/${project}`);
  const things = page.getByRole("region", { name: "Things" });
  const blocked = things.getByRole("link", { name: /^Publish the release/ });
  await expect(blocked).toContainText("Blocked");
  await expect(blocked).toContainText("It waits for “Write the release notes” to be done.");
  await expect(things.getByRole("link", { name: /^Write the release notes/ })).toContainText("Ready");
  await expect(things.getByRole("link", { name: /Set up the project/ })).toHaveCount(0);

  await things.getByText("Show completed").click();
  await expect(things.getByRole("link", { name: /Set up the project/ })).toContainText("Done");

  await blocked.click();
  await expect(page).toHaveURL(/#\/files\/Projects\/2025-03-02-1015-example-app\/Publish%20the%20release\.thing\.md$/);
  await expect(page.getByRole("heading", { level: 2, name: "Publish the release" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "It waits for" })).toBeVisible();
});

test("a folder in Files marks each Thing with its state, and a change shows with no reload (#1590)", async ({
  page,
}, info) => {
  const folder = "Projects/2025-03-02-1015-example-app";
  const name = `Mark me ${info.project.name}`;
  const post = (data: unknown): Promise<unknown> => page.request.post("/api/things/change", { data });
  await post({ action: "create", name, folder, form: {} });
  await page.goto(`/#/files/${folder}`);
  const list = page.getByRole("list", { name: /^Contents of / }).last();
  const markOf = (thing: string): Locator => list.getByRole("link", { name: thing }).getByRole("img");
  await expect(markOf("Publish the release")).toHaveAccessibleName("Thing: Blocked");
  await expect(markOf("Set up the project")).toHaveAccessibleName("Thing: Done");
  await expect(markOf(name)).toHaveAccessibleName("Thing: Ready");
  // The mark says that the file is a Thing, so the row drops the whole end of the name.
  await expect(list.getByRole("link", { name }).locator(".files-name-text")).toHaveText(name);
  await expect(list.getByRole("link", { name: "AGENTS.md" }).locator(".files-badge")).toHaveText("MD");
  await post({ action: "complete", reference: `${folder}/${name}.thing.md` });
  await expect(markOf(name)).toHaveAccessibleName(/^Thing: Done/);
  await post({ action: "delete", reference: `${folder}/${name}.thing.md` });
  await expect(markOf(name)).toHaveAccessibleName("Thing: Deleted");
});

test("a raw save changes the mark of a Thing with no reload, and the search shows the same mark (#1590)", async ({
  page,
}, info) => {
  const folder = "Projects/2025-03-02-1015-example-app";
  const name = `Rewrite me ${info.project.name}`;
  await page.request.post("/api/things/change", { data: { action: "create", name, folder, form: {} } });
  await page.goto(`/#/files/${folder}`);
  const row = page.getByRole("list", { name: /^Contents of / }).getByRole("link", { name });
  await expect(row.getByRole("img")).toHaveAccessibleName("Thing: Ready");
  await row.click();
  const file = page.getByRole("region", { name: "File text" });
  await file.getByRole("button", { name: "Edit" }).click();
  await file
    .getByRole("textbox", { name: /^Text of / })
    .fill("---\nrepetitions: 1\nrepetitionsUnit: total\ncompletionDates: [2025-03-03T10:00:00Z]\n---\n");
  await file.getByRole("button", { name: "Save" }).click();
  await expect(file.getByRole("textbox", { name: /^Text of / })).toHaveCount(0);
  // A phone shows one column, so the person goes back to the folder first.
  if (info.project.name === "phone") await page.getByRole("link", { name: "Up one folder" }).click();
  await expect(row.getByRole("img")).toHaveAccessibleName("Thing: Done");

  await page.getByRole("searchbox", { name: "Search the vault" }).fill(name);
  const found = page.getByRole("list", { name: "Search results" }).getByRole("link", { name });
  await expect(found.getByRole("img")).toHaveAccessibleName("Thing: Done");
  await page.request.post("/api/things/change", {
    data: { action: "delete", reference: `${folder}/${name}.thing.md` },
  });
});

test("a tap on a Thing file in Files opens its page, and Form opens its fields", async ({ page }) => {
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app");
  await page
    .getByRole("link", { name: /Write the release notes/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { level: 2, name: "Write the release notes" })).toBeVisible();
  await expect(page.getByRole("form", { name: "Fields of the Thing" })).toHaveCount(0);
  await chooseFileView(page, "Form");
  await expect(page.getByRole("form", { name: "Fields of the Thing" }).getByLabel("Name")).toHaveValue(
    "Write the release notes",
  );
});

test("Try again after a failed read shows the Thing with no error", async ({ page }) => {
  // The page can read the Thing more than once at the start, so each read fails until the tap.
  let fails = true;
  await page.route("**/api/things/thing?*", (route) =>
    fails ? route.fulfill({ status: 500, json: { error: "The demo read failed." } }) : route.continue(),
  );
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app/Write%20the%20release%20notes.thing.md");
  await expect(page.getByRole("alert")).toContainText("The demo read failed.");
  fails = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Write the release notes" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a case lists its Things", async ({ page }) => {
  await page.goto("/#/cases/2026-05-15-phone-repair");
  const things = page.getByRole("region", { name: "Things" });
  await expect(things.getByRole("link", { name: /Take the phone to the shop/ })).toBeVisible();
});

test("the Thing view adds a Thing, edits a field, completes, deletes and restores it, and the file changes each time", async ({
  page,
}, testInfo) => {
  const name = `Order stickers ${testInfo.project.name}`;
  await page.goto(`/${project}`);
  const things = page.getByRole("region", { name: "Things" });
  await things.getByLabel("Name of the new Thing").fill(name);
  await things.getByRole("button", { name: "Add" }).click();
  await expect(page).toHaveURL(new RegExp(`Order%20stickers%20${testInfo.project.name}\\.thing\\.md$`));

  const form = page.getByRole("form", { name: "Fields of the Thing" });
  await form.getByRole("group", { name: "Importance" }).getByRole("button", { name: "Critical" }).click();
  const save = form.getByRole("button", { name: "Save" });
  await expect(save).toBeEnabled();
  await save.click();
  // Save is also off while the save runs. Cancel goes off only when the form has nothing left to save, and before that
  // Raw asks about the unsaved change.
  await expect(form.getByRole("button", { name: "Cancel" })).toBeDisabled();
  // The form loads the saved Thing again, with nothing left to save.
  await expect(save).toBeDisabled();
  // Eva tells each page of the save. This page must not take it for a change elsewhere (#1426).
  await expect(page.getByText("This Thing changed.", { exact: false })).toHaveCount(0);
  await expect(
    form.getByRole("group", { name: "Importance" }).getByRole("button", { name: "Critical" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expectRaw(page, ["importance: critical"]);

  await page.getByRole("button", { name: "Complete" }).click();
  await expect(page.locator(".thing-state .pill").first()).toHaveText("Done");
  await expectRaw(page, ["completionDates"]);

  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.locator(".thing-state .pill").first()).toHaveText("Deleted");
  await expectRaw(page, ["deletionDate"]);

  await page.getByRole("button", { name: "Restore" }).click();
  await expect(page.locator(".thing-state .pill").first()).toHaveText("Done");
  await expectRaw(page, [], ["deletionDate"]);
});

test("a rejection with an unmet Need adds the Need, and the Thing says that it waits for it", async ({
  page,
}, testInfo) => {
  const name = `Paint the fence ${testInfo.project.name}`;
  await page.goto(`/${project}`);
  const things = page.getByRole("region", { name: "Things" });
  await things.getByLabel("Name of the new Thing").fill(name);
  await things.getByRole("button", { name: "Add" }).click();
  await expect(page.getByRole("form", { name: "Fields of the Thing" })).toBeVisible();

  await page.getByRole("button", { name: "Reject" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /There is an unmet Need/ }).click();
  const need = `No rain ${testInfo.project.name}`;
  await dialog.getByLabel("A new Need").fill(need);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await dialog.getByRole("button", { name: "Reject" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: `It needs “${need}”, which is not met now.` })).toBeVisible();
  await expectRaw(page, ["lastRejection", need]);
});

test("an unsaved form stops an action, and Raw asks first", async ({ page }, testInfo) => {
  const name = `Wash the car ${testInfo.project.name}`;
  await page.goto(`/${project}`);
  const things = page.getByRole("region", { name: "Things" });
  await things.getByLabel("Name of the new Thing").fill(name);
  await things.getByRole("button", { name: "Add" }).click();
  const form = page.getByRole("form", { name: "Fields of the Thing" });
  await form.getByLabel("Description").fill("With soap");

  await page.getByRole("button", { name: "Complete" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Save or cancel your changes first." })).toBeVisible();
  await expect(form.getByLabel("Description")).toHaveValue("With soap");

  await page.getByRole("group", { name: "File view" }).getByRole("button", { name: "Raw" }).click();
  const question = page.getByRole("dialog");
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: /^Discard/ }).click();
  await expect(page.locator(".files-text").first()).not.toContainText("With soap");
});

test("the home page starts a Things session with no chat, asks for another Thing, and ends the session (#1413)", async ({
  page,
}, testInfo) => {
  // Two Things of its own, so "Another one" has a choice whatever other tests completed.
  const made: string[] = [];
  for (const name of ["Tune the guitar", "Oil the hinges"]) {
    const answer = await page.request.post("/api/things/change", {
      data: { action: "create", name: `${name} ${testInfo.project.name}`, folder: "Life/Things", form: {} },
    });
    made.push(((await answer.json()) as { thing: { path: string } }).thing.path);
  }
  try {
    // Another test can leave a session: each run starts with none.
    await page.request.post("/api/things/session", { data: { action: "end", clearActive: true } });
    await page.goto("/#/home");
    const card = page.getByRole("region", { name: "Things session" });
    await card.getByRole("button", { name: "Start doing Things" }).click();
    const start = page.getByRole("dialog", { name: "Start doing Things" });
    await expect(start.getByLabel("Until when are you free?")).not.toHaveValue("");
    await start.getByRole("button", { name: "Start", exact: true }).click();
    await expect(start).toBeHidden();

    const active = card.locator(".session-thing .session-name");
    await expect(active).not.toBeEmpty();
    await expect(card.getByText(/left$/)).toBeVisible();
    const first = await active.textContent();

    await card.locator(".session-thing").click();
    const sheet = page.getByRole("dialog", { name: "Things session" });
    await sheet.getByRole("button", { name: "Reject" }).click();
    const reject = page.getByRole("dialog", { name: /^Reject / });
    await expect(reject.getByRole("heading", { name: "Why not now?" })).toBeVisible();
    await reject.getByRole("button", { name: "Cancel" }).click();
    await sheet.getByRole("button", { name: "Another one" }).click();
    await expect(sheet.getByRole("heading", { level: 2 })).not.toHaveText(first ?? "");

    // Cancel goes back to the session, not to the card.
    await sheet.getByRole("button", { name: "End the session" }).click();
    await page.getByRole("dialog", { name: "End the session" }).getByRole("button", { name: "Cancel" }).click();
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "End the session" }).click();
    await page
      .getByRole("dialog", { name: "End the session" })
      .getByRole("button", { name: "End, and clear it" })
      .click();
    await expect(card.getByRole("button", { name: "Start doing Things" })).toBeVisible();
  } finally {
    for (const path of made)
      await page.request.post("/api/things/change", { data: { action: "delete", reference: path } });
  }
});

test("a change from outside the page shows in the open list, with no reload (#1426)", async ({ page }, testInfo) => {
  const name = `Call the printer ${testInfo.project.name}`;
  await page.goto(`/${project}`);
  const things = page.getByRole("region", { name: "Things" });
  await expect(things.getByRole("link", { name: /^Write the release notes/ })).toBeVisible();
  // As a chat or another page would. A change of `eva things` sends the same event: the unit tests prove its route.
  const created = await page.request.post("/api/things/change", {
    data: { action: "create", name, folder: "Projects/2025-03-02-1015-example-app", form: {} },
  });
  expect(created.ok()).toBe(true);
  const { thing } = (await created.json()) as { thing: { path: string } };
  try {
    await expect(things.getByRole("link", { name: new RegExp(`^${name}`) })).toBeVisible();
  } finally {
    await page.request.post("/api/things/change", { data: { action: "delete", reference: thing.path } });
  }
});

test("a change from outside keeps an unsaved form, and Load again shows the change (#1426)", async ({
  page,
}, testInfo) => {
  const name = `Fix the gate ${testInfo.project.name}`;
  await page.goto(`/${project}`);
  const things = page.getByRole("region", { name: "Things" });
  await things.getByLabel("Name of the new Thing").fill(name);
  await things.getByRole("button", { name: "Add" }).click();
  const form = page.getByRole("form", { name: "Fields of the Thing" });
  const reference = `Projects/2025-03-02-1015-example-app/${name}.thing.md`;
  try {
    await form.getByLabel("Description").fill("With a new lock");
    const shown = (await (await page.request.get(`/api/things/thing?ref=${encodeURIComponent(reference)}`)).json()) as {
      version: string;
    };
    const edited = await page.request.post("/api/things/change", {
      data: { action: "edit", reference, version: shown.version, form: { durationMax: "2h" } },
    });
    expect(edited.ok()).toBe(true);
    const problem = page.getByText("This Thing changed. Load it again to see the change.");
    await expect(problem).toBeVisible();
    await expect(form.getByLabel("Description")).toHaveValue("With a new lock");

    await page.getByRole("button", { name: "Load again" }).click();
    await expect(problem).toHaveCount(0);
    await expect(form.getByLabel("Description")).toHaveValue("");
    await expectRaw(page, ["2h"]);
  } finally {
    await page.request.post("/api/things/change", { data: { action: "delete", reference } });
  }
});

/** The filters: beside the list on a computer, in a sheet on a phone. */
async function filtersOf(page: Page, isPhone: boolean): Promise<Locator> {
  if (!isPhone) return page.getByRole("complementary", { name: "Filters" });
  await page.getByRole("button", { name: /^Filters/ }).click();
  return page.getByRole("dialog", { name: "Filters" });
}

test("the Things page lists every open Thing, searches, filters, sorts and opens a Thing (#1440)", async ({
  page,
}, testInfo) => {
  const isPhone = testInfo.project.name === "phone";
  await page.goto("/#/things");
  const list = page.getByRole("region", { name: "Every Thing" });
  // A loose Thing shows with its place and its days left. A done and a deleted Thing hide.
  await expect(list.getByRole("link", { name: /^Renew the passport/ })).toContainText(
    "No project or case · 5 days left",
  );
  await expect(list.getByRole("link", { name: /^Write the release notes/ })).toContainText("example-app");
  // A blocked Thing hides at the start (#1568).
  await expect(list.getByRole("link", { name: /^Publish the release/ })).toHaveCount(0);
  await expect(list.getByRole("link", { name: /Set up the project/ })).toHaveCount(0);
  await expect(list.getByRole("link", { name: /Learn the banjo/ })).toHaveCount(0);

  const filters = await filtersOf(page, isPhone);
  const chosen = filters.locator('button[aria-pressed="true"]');
  await expect(chosen).toHaveText([/^To do/, /^Not started/, /^Ongoing/, /^Not deleted/]);
  await filters
    .getByRole("group", { name: "Readiness" })
    .getByRole("button", { name: /^Blocked \d/ })
    .click();
  if (isPhone) await page.getByRole("dialog", { name: "Filters" }).getByRole("button", { name: "Close" }).click();

  // The search works by similarity, as in the original (#1450): the most similar Things show first.
  await page.getByRole("searchbox", { name: "Search the Things" }).fill("relase");
  await expect(list.getByRole("link").nth(0)).toHaveAccessibleName(/^Publish the release/);
  await expect(list.getByRole("link").nth(1)).toHaveAccessibleName(/^Write the release notes/);
  await page.getByRole("searchbox", { name: "Search the Things" }).fill("xyzzy");
  await expect(list.getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "No Thing matches “xyzzy”" })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search the Things" }).fill("");

  if (isPhone) await filtersOf(page, isPhone);
  await filters
    .getByRole("group", { name: "Completion" })
    .getByRole("button", { name: /^Done \d/ })
    .click();
  await filters
    .getByRole("group", { name: "Archive" })
    .getByRole("button", { name: /^Deleted \d/ })
    .click();
  if (isPhone) await page.getByRole("dialog", { name: "Filters" }).getByRole("button", { name: "Close" }).click();
  await expect(list.getByRole("link", { name: /Set up the project/ })).toBeVisible();
  await expect(list.getByRole("link", { name: /Learn the banjo/ })).toBeVisible();

  const lastChange = page.getByRole("group", { name: "Sort by" }).getByRole("button", { name: "Last change" });
  await lastChange.click();
  await expect(lastChange).toHaveAttribute("aria-pressed", "true");

  await list.getByRole("link", { name: /^Renew the passport/ }).click();
  await expect(page).toHaveURL(/#\/files\/Life\/Things\/Renew%20the%20passport\.thing\.md$/);
  await expect(page.getByRole("heading", { level: 2, name: "Renew the passport" })).toBeVisible();

  // The page keeps the filters and the sort as the person left them.
  await page.goBack();
  await expect(list.getByRole("link", { name: /Learn the banjo/ })).toBeVisible();
});

test("the Things card of a project opens the Things page with only that project (#1440)", async ({ page }) => {
  await page.goto(`/${project}`);
  await page.getByRole("region", { name: "Things" }).getByRole("link", { name: "Search" }).click();
  await expect(page).toHaveURL(/#\/things$/);
  const list = page.getByRole("region", { name: "Every Thing" });
  await expect(list.getByRole("link", { name: /^Write the release notes/ })).toBeVisible();
  // The page of one project also shows its blocked Things (#1568).
  await expect(list.getByRole("link", { name: /^Publish the release/ })).toContainText("Blocked");
  await expect(list.getByRole("link", { name: /^Renew the passport/ })).toHaveCount(0);
});

test("a project with no Thing opens the Things page empty, with its place chip to turn off (#1440)", async ({
  page,
}, testInfo) => {
  await page.goto("/#/things/Projects%2F2026-01-01-0900-habits-widget");
  const list = page.getByRole("region", { name: "Every Thing" });
  await expect(list.getByText("No Thing fits these filters.")).toBeVisible();
  if (testInfo.project.name === "phone") await page.getByRole("button", { name: /^Filters/ }).click();
  await expect(
    page.getByRole("group", { name: "Place" }).getByRole("button", { name: /^habits-widget 0/ }),
  ).toHaveAttribute("aria-pressed", "true");
});
