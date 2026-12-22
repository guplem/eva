import { expect, test } from "@playwright/test";
import { waitUntilNewestChatSeen } from "./support/chat.ts";
import { rightClickInView } from "./support/layout.ts";
import { logIn } from "./support/login.ts";
import { chooseFromMore } from "./support/navigation.ts";
import { openProjects } from "./support/projects.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("New project: the form creates a project and opens its page", async ({ page }, testInfo) => {
  const name = `Form app ${testInfo.project.name}`;
  await logIn(page);
  await openProjects(page);
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  await form.getByLabel("Project type").selectOption("software");
  // The demo has no GitHub login, so the form says what to set up instead of a send that fails.
  await expect(form.getByLabel(/Create a GitHub repository/)).toBeDisabled();
  await expect(form).toContainText("Log in to GitHub");
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Description").fill("Made from the form.");
  await form.getByLabel("Status").selectOption("paused");
  await form.getByLabel(/^Tags/).fill("demo form");
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.locator("main").getByRole("heading", { level: 1 })).toHaveText(name);
  await expect(page.locator("main")).toContainText("Made from the form.");
});

test("New project: a general project opens its page, and its chat works in the folder and takes files (#768)", async ({
  page,
}, testInfo) => {
  const name = `House ${testInfo.project.name}`;
  await logIn(page);
  await openProjects(page);
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  // General comes first and is picked. It offers a Drive folder, but no repository.
  await expect(form.getByLabel("Project type")).toHaveValue("general");
  await expect(form.getByLabel(/Create a GitHub repository/)).toHaveCount(0);
  await expect(form.getByLabel(/Create a Google Drive folder/)).toHaveCount(1);
  await form.getByLabel("Name").fill(name);
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(form).toHaveCount(0);
  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(name);
  await expect(main.getByRole("heading", { name: "Chats" })).toBeVisible();
  await expect(main.locator(".clone-chat")).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Repository setup" })).toHaveCount(0);
  await main.getByRole("button", { name: /New chat/ }).click();
  await page.getByRole("menuitem", { name: "In the project folder" }).click();
  const header = page.locator(".main-header");
  await expect(header.locator(".mode-chip-label")).toHaveText("Project");
  await expect(page.getByRole("button", { name: "Attach a file" })).toBeVisible();
  await page.getByRole("button", { name: name, exact: true }).first().click();
  if (testInfo.project.name === "phone") await page.getByRole("button", { name: "Back to the projects" }).click();
  const card = page.getByRole("navigation", { name: "Projects" }).getByRole("button", { name: new RegExp(name) });
  await expect(card).toContainText("General · 1 chat");
});

test("New project: a specialist opens its first chat, and its page lists its chats with no clone (#703)", async ({
  page,
}, testInfo) => {
  const name = `Coach ${testInfo.project.name}`;
  await logIn(page);
  await openProjects(page);
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  await form.getByLabel("Project type").selectOption("specialist");
  // A specialist keeps its work in the vault, so the form offers no repository and no Drive folder.
  await expect(form.getByLabel(/Create a GitHub repository/)).toHaveCount(0);
  await expect(form.getByLabel(/Create a Google Drive folder/)).toHaveCount(0);
  await form.getByLabel("Name").fill(name);
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(form).toHaveCount(0);
  const header = page.locator(".main-header");
  await expect(header.getByText("Specialist", { exact: true })).toBeVisible();
  await expect(header).not.toContainText("clone-");
  // Every chat takes files: a specialist's land in its project's received folder (#768).
  await expect(page.getByRole("button", { name: "Attach a file" })).toBeVisible();
  const composer = page.getByLabel("Message").first();
  await composer.fill("Plan my training week");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText("Plan my training week");
  await page.getByRole("button", { name: name, exact: true }).first().click();
  const main = page.locator("main");
  await expect(main.getByRole("heading", { name: "Chats" })).toBeVisible();
  await expect(main.getByRole("heading", { name: "Clones" })).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Repository setup" })).toHaveCount(0);
  await expect(main.locator(".clone-chat")).toHaveCount(1);
  // A phone shows the list as its own page.
  if (testInfo.project.name === "phone") await page.getByRole("button", { name: "Back to the projects" }).click();
  const card = page.getByRole("navigation", { name: "Projects" }).getByRole("button", { name: new RegExp(name) });
  await expect(card).toContainText("Specialist · 1 chat");
});

test("a Project chat marked as unread leaves for its project page, which shows it as unread (#1101)", async ({
  page,
}, testInfo) => {
  const name = `Reminder ${testInfo.project.name}`;
  await logIn(page);
  await openProjects(page);
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  await form.getByLabel("Project type").selectOption("specialist");
  await form.getByLabel("Name").fill(name);
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(form).toHaveCount(0);
  const composer = page.getByLabel("Message").first();
  await composer.fill("Keep this answer for later");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText("Keep this answer for later");
  await waitUntilNewestChatSeen(page);

  await chooseFromMore(page, "Mark as unread");
  const main = page.locator("main");
  await expect(main.getByRole("heading", { name: "Chats" })).toBeVisible();
  const row = main.locator(".clone-chat");
  await expect(row.locator(".status-pill")).toHaveText("Unread");
  // An unread chat has nothing left to mark.
  await rightClickInView(row);
  const menu = page.getByRole("menu", { name: /^Actions of/ });
  await expect(menu.getByRole("menuitem", { name: "Rename" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Mark as unread" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Mark it as seen, so the shared demo keeps no unread chat.
  const sessions = (await (await page.request.get("/api/sessions")).json()) as { id: string; createdAt: string }[];
  const newest = sessions.reduce((a, b) => (a.createdAt > b.createdAt ? a : b));
  await page.request.post(`/api/sessions/${newest.id}/seen`, { data: { turnCount: 1 } });
});

test("New project: a failed read of the settings turns the steps off and says so", async ({ page }) => {
  await logIn(page);
  await openProjects(page);
  await page.route("**/api/settings", (route) => route.fulfill({ status: 500, json: { error: "Busy." } }));
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  await expect(form.getByLabel(/Create a Google Drive folder/)).toBeDisabled();
  await expect(form).toContainText("Eva could not read the settings.");
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
});

test("New project: the repository asks for a type and a visibility, and warns only when it applies", async ({
  page,
}) => {
  await logIn(page);
  await openProjects(page);
  // The demo has no GitHub login, so the page reads settings that say it has one.
  await page.route("**/api/settings", async (route) => {
    const settings = (await (await route.fetch()).json()) as { secretsSet: Record<string, boolean> };
    await route.fulfill({ json: { ...settings, secretsSet: { ...settings.secretsSet, githubToken: true } } });
  });
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  await form.getByLabel("Project type").selectOption("software");
  await form.getByLabel(/Create a GitHub repository/).check();
  await expect(form.getByLabel("Repository type")).toHaveValue("standard");
  await expect(form.getByLabel("Visibility")).toHaveValue("private");
  await expect(form).not.toContainText("CI minutes");
  await form.getByLabel("Repository type").selectOption("vibe-coded");
  await expect(form).toContainText("CI minutes");
  await form.getByLabel("Visibility").selectOption("public");
  await expect(form).not.toContainText("CI minutes");
  await expect(form).toContainText("Anyone can read the code of a public repository.");
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
});

test("New project: a failed step keeps the project and says why", async ({ page }) => {
  await page.route("**/api/projects", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    return route.fulfill({
      status: 201,
      json: { projectId: "2025-03-02-1015-example-app", github: { problem: "name already exists" }, drive: null },
    });
  });
  await logIn(page);
  await openProjects(page);
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  await form.getByLabel("Name").fill("Example app");
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(form.getByRole("status")).toHaveText("Eva could not create the GitHub repository: name already exists");
  await form.getByRole("button", { name: "Open the project" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.locator("main").getByRole("heading", { level: 1 })).toHaveText("Example app");
});
