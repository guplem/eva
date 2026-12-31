import { expect, test } from "@playwright/test";
import { logIn } from "./support/login.ts";
import { openEvaWork } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Eva's work page: open it from the main navigation, and list Eva's Things with the one that is off (#1417)", async ({
  page,
}) => {
  await logIn(page);
  await openEvaWork(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Eva's work");
  if (test.info().project.name !== "phone") {
    await expect(page.getByRole("button", { name: "Eva's work", exact: true })).toHaveAttribute("aria-current", "page");
  }
  const things = page.getByRole("region", { name: "Eva's work" });
  // The demo Thing that is off says so in words, and the one that starts in 2099 waits.
  await expect(things.getByRole("link", { name: /^Water the plants/ })).toContainText("Off");
  await expect(things.getByRole("link", { name: /^Daily summary/ })).toContainText("Waiting");
  await things.getByRole("link", { name: /^Water the plants/ }).click();
  await expect(page).toHaveURL(/#\/eva-work\/demo-water-plants$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Water the plants");
  const form = page.getByRole("form", { name: "Fields of the Thing" });
  await expect(form.getByLabel("Fixed message")).toHaveValue("Water the plants.");
  await expect(page.getByRole("switch", { name: "Run Water the plants" })).toHaveAttribute("aria-checked", "false");
  await page.getByRole("button", { name: "Back to Eva's work" }).click();
  await expect(page).toHaveURL(/#\/eva-work$/);
});

test("Eva's work page: add a Thing, edit its steps, turn it off and on, and delete it (#1417)", async ({
  page,
}, testInfo) => {
  const name = `Walk ${testInfo.project.name}`;
  await logIn(page);
  await openEvaWork(page);
  const things = page.getByRole("region", { name: "Eva's work" });
  await things.getByLabel("Name of the new Thing").fill(name);
  await things.getByRole("button", { name: "Add" }).click();
  // The new Thing opens on the page of Eva's work, by its id.
  await expect(page).toHaveURL(/#\/eva-work\/[^/]+$/);
  const reference = decodeURIComponent(new URL(page.url()).hash.slice("#/eva-work/".length));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  const form = page.getByRole("form", { name: "Fields of the Thing" });
  // A Thing of Eva has no rejection: nobody rejects her work.
  await expect(page.getByRole("button", { name: "Reject" })).toHaveCount(0);
  // A new Thing of Eva starts off, so it cannot run before the person writes its prompt and its time rule.
  await expect(page.getByText("It is off")).toBeVisible();
  await form.getByLabel("Prompt").fill("Plan my walk.");
  await form.getByRole("group", { name: "Model" }).getByRole("button", { name: "Fast" }).click();
  await form.getByLabel("Fixed message").fill("Time for a walk.");
  await form.getByLabel("File to send").fill("Notes/Route.md");
  const save = form.getByRole("button", { name: "Save" });
  await save.click();
  await expect(save).toBeDisabled();
  const read = async (): Promise<{ thing: { description: string | null; evaWork: unknown } }> =>
    (await (await page.request.get(`/api/things/thing?owner=eva&ref=${encodeURIComponent(reference)}`)).json()) as {
      thing: { description: string | null; evaWork: unknown };
    };
  expect((await read()).thing).toMatchObject({
    description: "Plan my walk.",
    evaWork: { model: "haiku", enabled: false, text: "Time for a walk.", file: "Notes/Route.md" },
  });
  // The switch turns the Thing on at once, and off again, and the list says so.
  const toggle = page.getByRole("switch", { name: `Run ${name}` });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  expect((await read()).thing.evaWork).toMatchObject({ enabled: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(page.getByText("It is off")).toBeVisible();
  expect((await read()).thing.evaWork).toMatchObject({ enabled: false });
  await page.getByRole("button", { name: "Back to Eva's work" }).click();
  await expect(things.getByRole("link", { name: new RegExp(`^${name}`) })).toContainText("Off");
  await things.getByRole("link", { name: new RegExp(`^${name}`) }).click();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  // A delete keeps the file for 30 days, and a deleted Thing never runs.
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.locator(".thing-state .pill").first()).toHaveText("Deleted");
});

test("an old address of the Schedules page opens Eva's work, and a schedule's id opens its Thing (#1417)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/schedules");
  await expect(page).toHaveURL(/#\/eva-work$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Eva's work");
  // A converted schedule keeps its id, so the link of its edit page still finds it.
  await page.goto("/#/schedules/demo-daily-summary/edit");
  await expect(page).toHaveURL(/#\/eva-work\/demo-daily-summary$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Daily summary");
  const form = page.getByRole("form", { name: "Fields of the Thing" });
  await expect(form.getByLabel("Prompt")).toHaveValue("Summarise my calendar for today.");
  await expect(form.getByRole("group", { name: "Model" }).getByRole("button", { name: "Fast" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("a Thing of Eva whose file has no id stays open after its first change", async ({ page }, testInfo) => {
  const name = `Handmade ${testInfo.project.name}`;
  await logIn(page);
  await page.goto("/#/eva-work");
  await page.getByRole("link", { name: new RegExp(`^${name}`) }).click();
  const toggle = page.getByRole("switch", { name: `Run ${name}` });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("alert")).toHaveCount(0);
  // The address holds the new id, so a reload opens the Thing too.
  await expect(page).toHaveURL(/#\/eva-work\/[0-9a-f-]{36}$/);
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
});
