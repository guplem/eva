import { expect, test } from "@playwright/test";
import { newChat, sendFirstMessage } from "./support/chat.ts";
import { ordinaryDay, showNoWidgets } from "./support/home.ts";
import { logIn } from "./support/login.ts";
import { chatsButton, openList } from "./support/navigation.ts";
import { openProjects, projectsButton } from "./support/projects.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the home greeting shows the face of the nav visor and says its state (#1178)", async ({ page }) => {
  await page.clock.setFixedTime(ordinaryDay);
  await showNoWidgets(page);
  await page.route("**/api/approvals", (route) =>
    route.fulfill({ json: [{ requestId: "r1", sessionId: "s1", toolName: "Bash", summary: "ls" }] }),
  );
  await logIn(page);
  await page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor").click();
  await expect(page).toHaveURL(/#\/home$/);
  const greeting = page.locator(".new-chat");
  await expect(greeting.getByRole("heading", { level: 2 })).toHaveText(/^Good (morning|afternoon|evening)\.$/);
  await expect(greeting).toContainText("1 approval waits for you.");
  await expect(greeting).not.toContainText("How can I help today?");
  await expect(greeting.locator(".mk.e-firm")).toBeVisible();
});

test("the visor opens the home page from a chat, and the home page has a bell and, on a phone, a gear (#761)", async ({
  page,
}) => {
  await logIn(page);
  // The visor leaves a chat for the home page, and the chat stays in the list.
  const chat = "A quiet morning walk by the river";
  await sendFirstMessage(page, chat);
  await expect(page).toHaveURL(/#\/chats\/[0-9a-f-]{36}$/);
  const title = page.getByRole("heading", { level: 1 });
  await page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor").click();
  await expect(page).toHaveURL(/#\/home$/);
  // The home page is not the New chat page (#1037): its header has no title on screen and no engine line.
  await expect(title).toHaveText("Home");
  await expect(title).toHaveClass(/visually-hidden/);
  await expect(page.locator(".main-header .sub")).toHaveCount(0);
  const buttons = page.locator(".home-buttons");
  const bell = buttons.getByRole("button", { name: /^Notifications/ });
  await expect(bell).toBeVisible();
  // The buttons sit at the right of the header, on the row of the title.
  const header = await page.locator(".main-header").boundingBox();
  const box = await buttons.boundingBox();
  expect(header!.x + header!.width - (box!.x + box!.width)).toBeLessThan(40);
  expect(box!.y).toBeLessThan(header!.y + header!.height);
  const gear = buttons.getByRole("button", { name: /^Settings/ });
  if (test.info().project.name === "desktop") {
    // A computer keeps Settings at the foot of the rail.
    await expect(gear).toHaveCount(0);
    await expect(
      page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^Settings/ }),
    ).toBeVisible();
  } else await expect(gear).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: /^Chats/ })
    .click();
  await openList(page);
  await expect(
    page.getByRole("navigation", { name: "Chats" }).getByRole("button", { name: chat }).first(),
  ).toBeVisible();
});

test("on a phone, the ☰ of the home page lists every page, and a tap opens one (#1037)", async ({ page }) => {
  await logIn(page);
  await page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor").click();
  await expect(page).toHaveURL(/#\/home$/);
  const menuButton = page.getByRole("button", { name: "All pages" });
  if (test.info().project.name === "desktop") {
    // A computer's rail shows every page, so its home page has no menu.
    await expect(menuButton).toHaveCount(0);
    return;
  }
  await menuButton.click();
  const menu = page.getByRole("menu", { name: "Pages" });
  for (const name of [
    "Chats",
    "Projects",
    "Files",
    "Eva's work",
    "Cases",
    "People",
    "Inventory",
    "Pets",
    "Periods",
    "Settings",
  ])
    await expect(menu.getByRole("menuitem", { name, exact: true })).toBeVisible();
  // Eva's work has no tab on a phone by default, so the menu is its way in.
  await menu.getByRole("menuitem", { name: "Eva's work", exact: true }).click();
  await expect(page).toHaveURL(/#\/eva-work$/);
  // In Chats, the ☰ still shows the chat list.
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: /^Chats/ })
    .click();
  await expect(page.getByRole("button", { name: "All pages" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Show the list/ })).toBeVisible();
});

test("the nav visor wears the Project eyes in Projects on a phone only, even on a special day", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-25T12:00:00"));
  await logIn(page);
  const visor = page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor .mk");
  // At rest, the visor wears the eyes of the day.
  await expect(visor).toHaveClass(/festive/);
  await expect(visor).toHaveClass(/f-spin/);
  await expect(visor).not.toHaveClass(/project-eyes/);
  await openProjects(page);
  // The tab is current first, so the computer check below does not pass before the page renders.
  await expect(page.getByRole("button", { name: projectsButton })).toHaveAttribute("aria-current", "page");
  if (test.info().project.name === "phone") {
    // The mode tells the person more than the day, so it wins.
    await expect(visor).toHaveClass(/project-eyes/);
    await expect(visor).not.toHaveClass(/festive/);
  } else {
    await expect(visor).not.toHaveClass(/project-eyes/);
  }
  await page.getByRole("button", { name: chatsButton }).click();
  await expect(visor).not.toHaveClass(/project-eyes/);
  await expect(visor).toHaveClass(/festive/);
});

test("on a special day, EVE greets with that day's eyes, and the tab icon wears them", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-25T12:00:00"));
  await logIn(page);
  await newChat(page);
  const greeting = page.locator(".new-chat");
  await expect(greeting.getByRole("heading", { level: 2 })).toHaveText("Merry Christmas!");
  await expect(greeting.locator(".mk.festive.f-spin")).toBeVisible();
  await expect(greeting.locator(".festive-decoration svg")).toBeVisible();
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", /^data:image\/svg\+xml,/);
});
