import { expect, type Locator, type Page } from "@playwright/test";

// The Projects page and its chats and clones.

/** The Projects button. A Project chat of another test can add its unread count to the name. */
export const projectsButton = /^Projects(?: \d+ unread chats?)?$/;

/**
 * A card of the project list. The home page and the Needs you card of the list name the same projects
 * in their chat rows and their timeline (#840).
 */
export function projectCard(page: Page, name: RegExp): Locator {
  return page.getByRole("navigation", { name: "Projects" }).locator("button.project-card").filter({ hasText: name });
}

/**
 * Opens Projects and waits for its list. With no project open, the list shows with no menu tap on
 * both sizes. openList would race: the menu button of the page before can still show for a moment.
 */
export async function openProjects(page: Page): Promise<void> {
  const button = page.getByRole("button", { name: projectsButton });
  await button.click();
  // Projects reopens the page that the person left, such as a project (#1206). A tap on the open entry opens the list.
  await expect(page).toHaveURL(/#\/projects(\/|$)/);
  if (!page.url().endsWith("#/projects")) await button.click();
  await expect(page).toHaveURL(/#\/projects$/);
  await expect(page.getByRole("navigation", { name: "Projects" })).toBeVisible();
}

/** Turns on the Paused and Closed chips: with Active, every status shows (#889). */
export async function showEveryStatus(page: Page): Promise<void> {
  const status = page.getByRole("group", { name: "Status", exact: true });
  for (const name of ["Paused", "Closed"]) await status.getByRole("button", { name }).click();
}

/**
 * Waits for the answer to a first message in a new clone, and denies the trust question if it comes.
 * Only the first chat in a clone asks; both screen sizes share one demo server. The live answer card
 * shows at once, so wait for the text of the answer, not for its card: an open question stops the turn.
 */
export async function answerInNewClone(page: Page, text: string): Promise<void> {
  const answer = page.locator(".message.answer").filter({ hasText: text }).first();
  const trustQuestion = page.getByRole("region", { name: "Eva asks for permission" });
  await expect(answer.or(trustQuestion)).toBeVisible();
  if (await trustQuestion.isVisible()) {
    await expect(trustQuestion).toContainText("Trust this repository");
    await trustQuestion.getByRole("button", { name: "Deny" }).click();
  }
  await expect(answer).toBeVisible();
}

/** Opens the page of the Example app project in Project mode. */
export async function openExampleApp(page: Page): Promise<void> {
  await openProjects(page);
  await page.getByLabel("Search projects").fill("example");
  await projectCard(page, /Example app/).click();
  await expect(page.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
}

/**
 * Starts a Project chat with "New chat" on the project page, and gives the name of its clone. Eva
 * picks the clone: a free one, or a new one (issue 521).
 */
export async function newProjectChat(page: Page): Promise<string> {
  const created = page.waitForResponse(
    (response) => response.url().endsWith("/api/sessions") && response.request().method() === "POST",
  );
  // The header's own menu: the title of an open chat is a "New chat" button inside the heading.
  await page.locator(".main-header > .more-picker > button").filter({ hasText: "New chat" }).click();
  // "New chat" asks for the kind of chat (issue 657).
  await page.getByRole("menuitem", { name: "In a clone" }).click();
  const clone = ((await (await created).json()) as { clone: string }).clone;
  await expect(page.getByText("Project mode")).toBeVisible();
  return clone;
}
