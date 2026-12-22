import { expect, test } from "@playwright/test";
import { waitUntilNoChatWorks } from "./support/chat.ts";
import { expectSmallPills, tapHeights } from "./support/layout.ts";
import { logIn } from "./support/login.ts";
import {
  newProjectChat,
  openExampleApp,
  openProjects,
  projectCard,
  projectsButton,
  showEveryStatus,
} from "./support/projects.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a right click on a project opens its pages from the menu", async ({ page }) => {
  await logIn(page);
  await openProjects(page);
  const card = projectCard(page, /Example app/);
  const menu = page.getByRole("menu", { name: /^Actions of / });
  // On a phone, earlier tests' projects push the card down, so the project list scrolls. Likely, a
  // refresh of the list while their chats end scrolls it again, and a scroll closes the menu (#768).
  await waitUntilNoChatWorks(page);
  await expect(async () => {
    await card.click({ button: "right" });
    await menu.getByRole("menuitem", { name: "Details" }).click({ timeout: 2_000 });
  }).toPass({ timeout: 10_000 });
  await expect(page.getByRole("heading", { name: /· Details$/ })).toBeVisible();
  await expect(menu).toHaveCount(0);
});

test("the project list shows its shape while it reads, not that no project matches", async ({ page }) => {
  let answer = (): void => undefined;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/projects?*", async (route) => {
    await answered;
    await route.continue();
  });
  await logIn(page);
  await openProjects(page);
  const list = page.getByRole("navigation", { name: "Projects" });
  await expect(list.getByText("Loading the projects…")).toBeAttached();
  await expect(list.locator(".skeleton .project-card").first()).toBeVisible();
  await expect(list.getByText("No project matches.")).toHaveCount(0);
  answer();
  await expect(projectCard(page, /Example app/)).toBeVisible();
  await expect(list.locator(".skeleton")).toHaveCount(0);
});

test("a failed first read of the projects says so, and Try again reads them", async ({ page }) => {
  let failing = true;
  await page.route("**/api/projects?*", async (route) => {
    if (failing) await route.fulfill({ status: 500, json: { error: "The vault is busy." } });
    else await route.continue();
  });
  await logIn(page);
  await openProjects(page);
  const list = page.getByRole("navigation", { name: "Projects" });
  await expect(list.getByText("Eva could not read the projects.")).toBeVisible();
  await expect(list.getByText("No project matches.")).toHaveCount(0);
  failing = false;
  await list.getByRole("button", { name: "Try again" }).click();
  await expect(projectCard(page, /Example app/)).toBeVisible();
});

test("the project page says that the clones load, not that there are none", async ({ page }) => {
  await logIn(page);
  let release = (): void => undefined;
  const answered = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/projects/*/clones", async (route) => {
    await answered;
    await route.continue();
  });
  await openProjects(page);
  await page.getByLabel("Search projects").fill("example");
  await projectCard(page, /Example app/).click();
  await expect(page.getByText("Loading the clones…")).toBeVisible();
  await expect(page.locator("main").getByText(/^No clones yet\./)).toHaveCount(0);
  release();
  await expect(page.getByText("Loading the clones…")).toHaveCount(0);
});

test("the project page shows the facts, the quick links and a clones section", async ({ page }) => {
  await logIn(page);
  await openExampleApp(page);
  const facts = page.getByRole("region", { name: "Project facts" });
  // A date shows in the language of the browser, so the test finds it by the value of the file.
  await expect(facts.locator('time[datetime="2025-03-02T10:15"]')).toBeVisible();
  await expect(facts.getByText("Deadline", { exact: true })).toBeVisible();
  await expect(facts.getByText("#web")).toBeVisible();
  const design = facts.getByRole("link", { name: /Figma/ });
  await expect(design).toHaveAttribute("href", "https://www.figma.com/file/example-app");
  const repository = facts.getByRole("link", { name: /github\.com\/example-owner\/example-app/ });
  await expect(repository).toHaveAttribute("href", "https://github.com/example-owner/example-app");
  await expect(repository).toHaveAttribute("target", "_blank");
  // The result has its own chip, and no second place in the facts.
  const result = facts.getByRole("link", { name: /^Result/ });
  await expect(result).toHaveAttribute("href", "https://example-owner.github.io/example-app");
  await expect(facts.getByText("Result", { exact: true })).toHaveCount(0);
  // A local remote has no web page, so it stays plain text.
  await expect(facts.getByRole("link")).toHaveCount(4);
  await expect(page.getByRole("region", { name: "Clones" }).getByRole("button", { name: "New clone" })).toBeVisible();

  await facts.getByRole("link", { name: "Open in Files" }).click();
  await expect(page).toHaveURL(/#\/files\/Projects\/2025-03-02-1015-example-app$/);
  await expect(page.getByRole("link", { name: /AGENTS\.md/ }).first()).toBeVisible();
});

test("a failed read of the clones does not say that the project has none", async ({ page }) => {
  await logIn(page);
  await page.route("**/api/projects/*/clones", (route) => route.fulfill({ status: 500, body: "{}" }));
  await openExampleApp(page);
  const clones = page.getByRole("region", { name: "Clones" });
  await expect(clones.getByText(/^A new clone is another copy/)).toBeVisible();
  await expect(page.locator("main").getByText(/^No clones yet\./)).toHaveCount(0);
});

test("the Status and Use chips filter the list together (#885, #889)", async ({ page }) => {
  await logIn(page);
  await openProjects(page);
  const status = page.getByRole("group", { name: "Status", exact: true });
  const use = page.getByRole("group", { name: "Use", exact: true });
  // Each row starts with its name, and has no All chip.
  await expect(status).toContainText(/^Status/);
  await expect(use).toContainText(/^Use/);
  await expect(
    page.getByRole("navigation", { name: "Projects" }).getByRole("button", { name: "All", exact: true }),
  ).toHaveCount(0);
  await expect(status.getByRole("button", { name: "Active" })).toHaveAttribute("aria-pressed", "true");
  for (const name of ["In use", "Not in use"]) {
    await expect(use.getByRole("button", { name, exact: true })).toHaveAttribute("aria-pressed", "true");
  }
  await expect(projectCard(page, /Example app/)).toBeVisible();
  await expect(projectCard(page, /Old tool/)).toHaveCount(0);
  // The person can pick more than one status.
  await status.getByRole("button", { name: "Closed" }).click();
  await expect(projectCard(page, /Old tool/)).toBeVisible();
  await expect(projectCard(page, /Example app/)).toBeVisible();
  await status.getByRole("button", { name: "Active" }).click();
  await expect(projectCard(page, /Example app/)).toHaveCount(0);
  // No status on shows the projects with no status. Every demo project has one.
  await status.getByRole("button", { name: "Closed" }).click();
  await expect(status.getByRole("button", { name: "Closed" })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("No project matches.")).toBeVisible();
  // Every status on filters nothing.
  for (const name of ["Active", "Paused", "Closed"]) await status.getByRole("button", { name }).click();
  await expect(projectCard(page, /Old tool/)).toBeVisible();
  await expect(projectCard(page, /Garden plan/)).toBeVisible();
  await use.getByRole("button", { name: "Not in use" }).click();
  await expect(projectCard(page, /Family recipes/)).toBeVisible();
  await expect(projectCard(page, /Example app/)).toHaveCount(0);
  await use.getByRole("button", { name: "Not in use" }).click();
  await use.getByRole("button", { name: "In use", exact: true }).click();
  await expect(projectCard(page, /Family recipes/)).toHaveCount(0);
  await expect(projectCard(page, /Example app/)).toBeVisible();
  // No Use chip on shows the projects with no in-use value: the ones not in use.
  await use.getByRole("button", { name: "Not in use" }).click();
  await expect(projectCard(page, /Family recipes/)).toHaveCount(0);
  await expect(projectCard(page, /Example app/)).toBeVisible();
  // A status word typed in the search wins over the chips.
  await page.getByLabel("Search projects").fill("status:in-use");
  await expect(projectCard(page, /Family recipes/)).toBeVisible();
  await expect(projectCard(page, /Old tool/)).toHaveCount(0);
});

test("the tag chips show only the projects with that tag", async ({ page }) => {
  await logIn(page);
  await openProjects(page);
  await showEveryStatus(page);
  await expect(projectCard(page, /Old tool/)).toBeVisible();
  const web = page.getByRole("group", { name: "Tag" }).getByRole("button", { name: "#web" });
  await web.click();
  await expect(projectCard(page, /Example app/)).toBeVisible();
  await expect(projectCard(page, /Old tool/)).toHaveCount(0);
  await web.click();
  await expect(projectCard(page, /Old tool/)).toBeVisible();
  // A tag word typed in the search wins over the chip.
  await web.click();
  await page.getByLabel("Search projects").fill("#legacy");
  await expect(projectCard(page, /Old tool/)).toBeVisible();
  await expect(projectCard(page, /Example app/)).toHaveCount(0);
});

test("a project with a bad front matter field shows its warnings", async ({ page }) => {
  await logIn(page);
  await openProjects(page);
  const project = projectCard(page, /Broken notes/);
  await expect(project).toContainText("1 warning");
  await project.click();
  await expect(page.getByRole("list", { name: "Warnings of Broken notes" })).toHaveText("repos must be a list of URLs");
});

test("on a phone, the project list is the page, and Back to the projects returns to it", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  await logIn(page);
  await page.getByRole("button", { name: projectsButton }).click();
  // No tap on the menu: with no project open, the list is already on the screen.
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  await expect(projectCard(page, /Example app/)).toBeVisible();
  expect(Math.min(...(await tapHeights(page.locator("button:visible"))))).toBeGreaterThanOrEqual(36);
  await expectSmallPills(page.locator(".filter-chip:visible"));
  await projectCard(page, /Example app/).click();
  await expect(page.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.getByRole("button", { name: "Back to the projects" }).click();
  await expect(projectCard(page, /Example app/)).toBeVisible();
});

test("on a phone, the Statistics button of the list opens the statistics, and Back returns to the list (#878)", async ({
  page,
}) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  await logIn(page);
  await page.getByRole("button", { name: projectsButton }).click();
  await page.getByRole("button", { name: "Statistics" }).click();
  await expect(page).toHaveURL(/#\/projects\/stats$/);
  await expect(page.getByRole("heading", { level: 1, name: "Statistics" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Timeline" })).toBeVisible();
  const chart = page.getByRole("region", { name: "By month" });
  await expect(chart).toBeVisible();
  // A tap on a month shows its numbers in the legend.
  await chart.getByRole("button", { name: /^1 / }).first().click();
  await expect(chart.locator(".month-chart-day")).toHaveText(/^1 [A-Z][a-z]{2} \d{4}$/);
  await page.getByRole("combobox", { name: "Time range" }).selectOption("custom");
  await expect(page.getByLabel("First day")).toBeVisible();
  await expect(page.getByLabel("Last day")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.getByRole("button", { name: "Back to the projects" }).click();
  await expect(projectCard(page, /Example app/)).toBeVisible();
});

test("on a computer, Back to the projects shows the home page, and its timeline opens a project (#840)", async ({
  page,
}) => {
  test.skip(test.info().project.name === "phone", "A phone shows the list as the home page.");
  await logIn(page);
  await openExampleApp(page);
  await page.getByRole("button", { name: "Back to the projects" }).click();
  const timeline = page.getByRole("region", { name: "Timeline" });
  await expect(timeline).toBeVisible();
  await expect(page.getByRole("region", { name: "Recent" })).toBeVisible();
  // Each status is a chip of the legend, and only Active is on at first (#881).
  const legend = timeline.getByRole("group", { name: "Legend" });
  await expect(legend.getByRole("button")).toHaveCount(3);
  await expect(legend.getByRole("button", { name: "Show the active projects" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const garden = timeline.getByRole("button", { name: "Garden plan, Paused" });
  await expect(garden).toHaveCount(0);
  await legend.getByRole("button", { name: "Show the paused projects" }).click();
  await expect(garden).toBeVisible();
  // A project in use shows only when its status is on, and its bar says In use (#859).
  const oldTool = timeline.getByRole("button", { name: "Old tool, Closed" });
  const recipes = timeline.getByRole("button", { name: "Family recipes, Closed, In use" });
  await expect(oldTool).toHaveCount(0);
  await expect(recipes).toHaveCount(0);
  await legend.getByRole("button", { name: "Show the closed projects" }).click();
  await expect(recipes).toBeVisible();
  // A project that closed before the range has no bar in it.
  await expect(oldTool).toHaveCount(0);
  await legend.getByRole("button", { name: "Show the closed projects" }).click();
  await expect(oldTool).toHaveCount(0);
  await expect(recipes).toHaveCount(0);
  // The range starts at the last 12 months, and the picker changes it (#878).
  const startedLine = page.getByText(/^In [^:]+: \d+ projects? started\.$/);
  await expect(startedLine).toHaveText(/^In the last 12 months: /);
  await expect(
    page.getByRole("region", { name: "By month" }).getByRole("button", { name: /^1 [A-Z][a-z]{2} \d{4}: / }),
  ).toHaveCount(13);
  await page.getByRole("combobox", { name: "Time range" }).selectOption("all");
  await expect(startedLine).toHaveText(/^In all: /);
  await timeline.getByRole("button", { name: /Example app/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
});

test("a timeline row shows its dates in a tooltip, on a hover and on a long press (#893)", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "A long press is checked once, with dispatched touch events.");
  await logIn(page);
  await page.goto("/#/projects/stats");
  const timeline = page.getByRole("region", { name: "Timeline" });
  await timeline
    .getByRole("group", { name: "Legend" })
    .getByRole("button", { name: "Show the closed projects" })
    .click();
  const recipes = timeline.getByRole("button", { name: "Family recipes, Closed, In use" });
  const tooltip = page.getByRole("tooltip");
  const words = /^Family recipesClosed · In use\d{1,2} [A-Z][a-z]{2} 2024 – \d{1,2} [A-Z][a-z]{2} \d{4} · \d+ /;
  await recipes.hover();
  await expect(tooltip).toHaveText(words);
  await page.mouse.move(0, 0);
  await expect(tooltip).toHaveCount(0);

  // A phone has no hover: a long press shows the tooltip, and its lift does not open the project.
  const longPress = (holdMs: number): Promise<void> =>
    recipes.evaluate(async (row, wait) => {
      const box = row.getBoundingClientRect();
      const init = {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        isPrimary: true,
        clientX: box.x + 10,
        clientY: box.y + 5,
      };
      row.dispatchEvent(new PointerEvent("pointerdown", init));
      await new Promise((resolve) => setTimeout(resolve, wait));
      row.dispatchEvent(new PointerEvent("pointerup", init));
      row.dispatchEvent(new MouseEvent("click", init));
    }, holdMs);
  await longPress(700);
  await expect(tooltip).toHaveText(words);
  await expect(page).toHaveURL(/#\/projects\/stats$/);
  // A short tap still opens the project.
  await longPress(0);
  await expect(page.getByRole("heading", { level: 1, name: "Family recipes" })).toBeVisible();
});

test("on a phone, Back goes from a clone's chat to its project, then to the project list", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  await logIn(page);
  await openExampleApp(page);
  await newProjectChat(page);
  await expect(page).toHaveURL(/#\/projects\/2025-03-02-1015-example-app\/chat\/[^/]+$/);
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
  await expect(page).toHaveURL(/#\/projects\/2025-03-02-1015-example-app$/);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  await expect(projectCard(page, /Example app/)).toBeVisible();
});

test("on a phone, the arrow of a clone's chat opens its project, and Back does not return to the chat", async ({
  page,
}) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  await logIn(page);
  await openExampleApp(page);
  await newProjectChat(page);
  // The chat has a page above it, so the arrow replaces the list button.
  await expect(page.getByRole("button", { name: "Show the list" })).toHaveCount(0);
  await page.getByRole("button", { name: "Back to the project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
  // The arrow stepped back, so the history did not grow: Back now leaves the project.
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
});

test("a reload keeps the open project page and its chat", async ({ page }) => {
  await logIn(page);
  await openExampleApp(page);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
  await newProjectChat(page);
  await page.reload();
  await expect(page.getByText("Project mode")).toBeVisible();
  await expect(page.locator(".main-header .sub")).toContainText("Example app ›");
});

test("on a short phone, a long project list scrolls, and no card cuts its text", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  // A screen shorter than the list makes the flex column squeeze each card to the 44 px of a button.
  await page.setViewportSize({ width: 375, height: 360 });
  await logIn(page);
  await page.getByRole("button", { name: projectsButton }).click();
  await expect(projectCard(page, /Example app/)).toBeVisible();
  const cut = await page
    .locator(".project-card")
    .evaluateAll((cards) => cards.filter((card) => card.scrollHeight > card.clientHeight + 1).length);
  expect(cut).toBe(0);
});
