import { expect, test, type Locator, type Page } from "@playwright/test";
import { chatIdNamed, expectBackgroundTasks, newAnsweredChat, waitUntilIdle } from "./support/chat.ts";
import { rightClickInView } from "./support/layout.ts";
import { logIn } from "./support/login.ts";
import { chatsButton, chooseFromMore, clickNewChat } from "./support/navigation.ts";
import { answerInNewClone, newProjectChat, openExampleApp, projectsButton } from "./support/projects.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

/** Clones every repository of the project with "New clone", and gives the card of the new clone. */
async function newCloneCard(page: Page): Promise<Locator> {
  const cards = page.locator(".clone-card");
  // The clones load after the page opens, so wait for the cards or for the empty text first.
  await expect(cards.first().or(page.locator("main").getByText(/^No clones yet\./))).toBeVisible();
  const before = await cards.count();
  const created = page.waitForResponse(
    (response) => response.url().endsWith("/clones") && response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "New clone" }).click();
  const name = ((await (await created).json()) as { name: string }).name;
  await expect(cards).toHaveCount(before + 1);
  // Not the last card: a new clone takes the first free number, which a deleted clone leaves.
  return page.getByRole("region", { name: `Clone ${name}` });
}

test("Project mode: search, a new clone with each repository and its branch, and a chat in a clone", async ({
  page,
}) => {
  await logIn(page);
  await openExampleApp(page);
  await expect(page.getByText("Projects/2025-03-02-1015-example-app")).toBeVisible();
  await expect(page.getByText("A web app for the client portal.")).toBeVisible();
  const card = await newCloneCard(page);
  // A clone holds every repository of the project, each with its own branch and state (issue 521).
  for (const repository of ["example-app", "remote"]) {
    const row = card.getByLabel(`Repository ${repository}`);
    await expect(row).toContainText("main");
    await expect(row.locator(".pill", { hasText: "Clean" })).toBeVisible();
  }
  // The card has no "New chat here": Eva picks the clone of a new chat.
  await expect(card.getByRole("button", { name: "New chat here" })).toHaveCount(0);
  await rightClickInView(card.locator(".clone-head").first());
  await expect(page.getByRole("menuitem", { name: "New chat here" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  const cloneName = await newProjectChat(page);
  await expect(page.locator(".main-header .sub")).toHaveText(
    `Example app › ${cloneName} · example-app: main · remote: main`,
  );
  // A received file goes into the clone as a copy, so a chat in a clone can attach one (#706).
  await expect(page.getByRole("button", { name: "Attach a file" })).toBeVisible();
  const composer = page.getByLabel("Message").first();
  await composer.fill("Fix the bug");
  await composer.press("Control+Enter");
  await answerInNewClone(page, "Fix the bug");
  // Project mode shows the same activity as Assistant mode.
  await expect(page.getByRole("button", { name: "Show 3 steps" }).first()).toHaveAttribute(
    "data-tooltip",
    "1 command, 1 tool",
  );
  await expectBackgroundTasks(page);

  // Another chat's tasks stay out of view. A project chat keeps the Assistant chat list unchanged.
  await page.getByRole("button", { name: "Example app", exact: true }).click();
  await newProjectChat(page);
  if (test.info().project.name === "desktop") {
    await expect(page.getByRole("complementary", { name: "This chat" })).toContainText("No background task runs now.");
  }
});

test("a second tap on New clone waits for the first clone, so it makes no other clone", async ({ page }) => {
  await logIn(page);
  let calls = 0;
  let answer = (): void => undefined;
  const slow = new Promise<void>((resolve) => (answer = resolve));
  // The page only counts the calls, so the demo project gets no clone from this test.
  await page.route("**/clones", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    calls += 1;
    await slow;
    return route.fulfill({ status: 500, json: { error: "The demo makes no clone." } });
  });
  await openExampleApp(page);
  const button = page.getByRole("button", { name: "New clone" });
  await button.click();
  await expect(page.getByRole("progressbar", { name: "Eva makes the new clone…" })).toBeVisible();
  // Playwright waits for a button with aria-disabled to turn on, so the press is forced, as a person can press it.
  await button.click({ force: true });
  answer();
  await expect(page.getByText("The demo makes no clone.")).toBeVisible();
  await expect(button).not.toHaveAttribute("aria-disabled", "true");
  expect(calls).toBe(1);
});

test("a clone has one chat, so a second new chat starts in another clone, and a right click deletes a clone after a strong warning", async ({
  page,
}) => {
  await logIn(page);
  await openExampleApp(page);
  const first = await newProjectChat(page);
  await page.getByRole("button", { name: "Example app", exact: true }).click();
  // The first chat has no message yet, so it keeps its clone.
  const second = await newProjectChat(page);
  expect(second).not.toBe(first);
  await page.getByRole("button", { name: "Example app", exact: true }).click();
  const firstCard = page.getByRole("region", { name: `Clone ${first}` });
  await expect(firstCard.locator(".clone-chat")).toHaveCount(1);
  await firstCard.locator(".clone-chat").click();
  await expect(page.locator(".main-header .sub")).toContainText(first);

  // A right click on a clone deletes it, after a strong warning about its chats.
  await page.getByRole("button", { name: "Example app", exact: true }).click();
  const secondCard = page.getByRole("region", { name: `Clone ${second}` });
  await expect(secondCard.locator(".clone-chat")).toHaveCount(1);
  await rightClickInView(secondCard.locator(".clone-head"));
  await page.getByRole("menuitem", { name: "Delete clone" }).click();
  const dialog = page.getByRole("dialog", { name: `Delete the clone ${second}` });
  await expect(dialog.locator(".callout.danger")).toContainText("1 chat");
  const remove = dialog.getByRole("button", { name: "Delete the clone and its chats" });
  await expect(remove).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(secondCard).toBeVisible();

  await rightClickInView(secondCard.locator(".clone-head"));
  await page.getByRole("menuitem", { name: "Delete clone" }).click();
  await dialog.getByLabel(/I understand/).check();
  await remove.click();
  await expect(dialog).toBeHidden();
  await expect(secondCard).toBeHidden();
});

test("a deleted project chat shows its project page again", async ({ page }) => {
  await logIn(page);
  await openExampleApp(page);
  await newProjectChat(page);
  await expect(page.getByText("Project mode")).toBeVisible();
  if (test.info().project.name === "phone") {
    // The crumbs and the mode chip leave the title room to read, on one row.
    const title = await page.getByRole("heading", { level: 1 }).boundingBox();
    const more = await page.getByRole("button", { name: "More actions" }).boundingBox();
    expect(title?.width ?? 0).toBeGreaterThanOrEqual(120);
    expect(Math.abs((title?.y ?? 0) - (more?.y ?? 0))).toBeLessThan(44);
  }
  await chooseFromMore(page, "Delete chat");
  await page
    .getByRole("dialog", { name: /^Delete “/ })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
});

test("the address #/chat/<id> opens a Project chat in its clone, and the address of its fork opens that fork", async ({
  page,
}) => {
  const title = `Forked project work (${test.info().project.name})`;
  await logIn(page);
  await openExampleApp(page);
  await newProjectChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill(title);
  await composer.press("Control+Enter");
  await answerInNewClone(page, title);
  const chatId = await chatIdNamed(page, title);
  await waitUntilIdle(page, chatId);
  await page.goto("/");
  await expect(page.getByRole("button", { name: chatsButton })).toHaveAttribute("aria-current", "page");
  await page.goto(`/#/chat/${chatId}`);
  await expect(page.getByRole("button", { name: projectsButton })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".message.user").first()).toContainText(title);
  await expect(page.getByText("Project mode")).toBeVisible();

  await page.getByRole("button", { name: "Retry" }).first().click();
  // A Project chat asks where the retry runs and from which files (issue 523).
  const choices = page.getByRole("dialog", { name: "Retry this answer" });
  await expect(choices.getByRole("button", { name: /^Undo and retry here/ })).toBeVisible();
  await expect(choices.getByRole("button", { name: /^Retry in a new clone/ })).toBeVisible();
  await choices.getByRole("button", { name: /^Retry here/ }).click();
  await expect(choices).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Branches from the start" })).toContainText("Fork 1");
  let forkId: string | undefined;
  await expect
    .poll(async () => {
      const sessions = (await (await page.request.get("/api/sessions")).json()) as { id: string; parentId: string }[];
      forkId = sessions.find((session) => session.parentId === chatId)?.id;
      return forkId;
    })
    .toBeDefined();

  await page.goto("/");
  await page.goto(`/#/chat/${forkId ?? ""}`);
  await expect(page.getByText("Project mode")).toBeVisible();
  await expect(page.locator(".message.user").first()).toContainText(title);
});

test("a fork of a project chat in a new clone opens there, and names the chat it came from", async ({ page }) => {
  // Not "new clone": other tests find the New clone button by that name.
  const title = `Fork with the files at an answer (${test.info().project.name})`;
  await logIn(page);
  await openExampleApp(page);
  await newProjectChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill(title);
  await composer.press("Control+Enter");
  await answerInNewClone(page, title);
  const chatId = await chatIdNamed(page, title);
  await waitUntilIdle(page, chatId);
  await page.getByRole("button", { name: "Fork", exact: true }).first().click();
  const choices = page.getByRole("dialog", { name: "Fork at this answer" });
  await expect(choices.getByRole("button", { name: /^This clone/ })).toBeVisible();
  await choices.getByRole("button", { name: /^New clone at this answer/ }).click();
  // The fork is the first chat of its clone, so the page opens it.
  await expect(page.locator(".forked-from")).toContainText(`Forked from ${title} in clone-`);
  await expect(page.locator(".message.user")).toHaveCount(0);
});

test("the address of a fork opens that fork, even when another branch is newer", async ({ page }) => {
  await logIn(page);
  const chatId = await chatIdNamed(page, await newAnsweredChat(page, "Linked fork"));
  await waitUntilIdle(page, chatId);
  await page.getByRole("button", { name: "Retry" }).first().click();
  const start = page.getByRole("group", { name: "Branches from the start" });
  await expect(start).toContainText("Fork 1 · 2 of 2");
  let forkId = "";
  await expect
    .poll(async () => {
      const sessions = (await (await page.request.get("/api/sessions")).json()) as { id: string; parentId: string }[];
      forkId = sessions.find((session) => session.parentId === chatId)?.id ?? "";
      return forkId;
    })
    .not.toBe("");
  await waitUntilIdle(page, forkId);

  // A new answer on the main line makes it the newest branch.
  await start.getByRole("button", { name: "Previous branch" }).click();
  const composer = page.getByLabel("Message").first();
  await composer.fill("Newer on the main line");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").nth(1)).toContainText("Newer on the main line");
  await waitUntilIdle(page, chatId);

  // Another chat is open, so the link changes the chat and the branch in one step.
  await clickNewChat(page);
  await page.goto(`/#/chat/${forkId}`);
  await expect(start).toContainText("Fork 1 · 2 of 2");
});

test("Project mode: the repository setup shows each item's light; Fix runs a direct fix, or opens a chat", async ({
  page,
}) => {
  await logIn(page);
  await openExampleApp(page);
  const openSetup = async (): Promise<Locator> => {
    await page.getByRole("button", { name: "Repository setup" }).click();
    await expect(page.getByRole("heading", { name: "Example app · Repository setup" })).toBeVisible();
    return page.getByRole("region", { name: "example-owner/example-app" });
  };
  let report = await openSetup();
  // The local remote is not on GitHub, so its report only says why.
  await expect(page.getByText("Only a repository on GitHub has a setup report.")).toBeVisible();
  // A repository with no type has no report until the person picks one. The other browser run may
  // have picked it already, so the choice is made each time.
  await report.getByLabel("Repository type").selectOption("vibe-coded");
  await expect(
    report.locator(".setup-item", { hasText: "Malware alerts" }).getByRole("img", { name: "Not checked" }),
  ).toBeVisible();
  // Eva copies a skill herself, so its Fix opens no chat.
  const skill = report.locator(".setup-item", { hasText: "Skill write-commit" });
  await expect(skill.getByRole("img", { name: "Missing" })).toBeVisible();
  await skill.getByRole("button", { name: "Fix Skill write-commit now" }).click();
  await expect(page.getByRole("heading", { name: "Example app · Repository setup" })).toBeVisible();
  report = page.getByRole("region", { name: "example-owner/example-app" });
  // The demo branch requires checks, so the copy waits in a pull request with auto-merge.
  await expect(
    report.getByText(
      "Skill write-commit: Eva opened the pull request https://github.com/example-owner/example-app/pull/1.",
      { exact: false },
    ),
  ).toBeVisible();
  await expect(report.getByRole("link", { name: "https://github.com/example-owner/example-app/pull/1" })).toBeVisible();
  // Git hooks depend on the project's stack, so a coding agent adds them.
  const hooks = report.locator(".setup-item", { hasText: "Git hooks" });
  await hooks.getByRole("button", { name: "Fix Git hooks in a new chat" }).click();
  // The fix waits in the box of a new chat with Eva. The person sends it.
  await expect(page).toHaveURL(/#\/chats\/new$/);
  const box = page.getByRole("region", { name: "New chat", exact: true }).getByRole("textbox", { name: "Message" });
  await expect(box).toHaveValue(/^@project:2025-03-02-1015-example-app In example-owner\/example-app, add git hooks/);
  // Other tests share the New chat page, so its text goes away.
  await box.fill("");

  await openExampleApp(page);
  report = await openSetup();
  await report.getByRole("button", { name: /Fix all/ }).click();
  await expect(page).toHaveURL(/#\/chats\/new$/);
  await expect(box).toHaveValue(/^@project:2025-03-02-1015-example-app /);
  await expect(box).toHaveValue(/Open one pull request for all the file changes\./);
  // Eva turned auto-merge on herself, so the chat gets only the rest.
  await expect(box).not.toHaveValue(/allow_auto_merge=true/);
  await expect(box).toHaveValue(/add git hooks/);
  await box.fill("");
});

test("Stay on unsaved changes makes no clone, also not at the next open of the project", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name === "phone",
    "A phone shows the list over the page, so the menu needs a wide screen.",
  );
  await logIn(page);
  let clones = 0;
  await page.route("**/clones", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    clones += 1;
    return route.fulfill({ status: 500, json: { error: "The demo makes no clone." } });
  });
  await page.goto("/#/projects/2025-03-02-1015-example-app/details");
  const title = page.getByLabel("Title", { exact: true });
  await title.fill("Another title");
  const card = page.locator(".project-card", { hasText: "Example app" }).first();
  await card.click({ button: "right" });
  await page.getByRole("menuitem", { name: "New clone" }).click();
  await page.getByRole("dialog", { name: "Unsaved changes" }).getByRole("button", { name: "Stay" }).click();
  await title.fill("Example app");
  await page.locator(".main-header").getByRole("button", { name: "Back" }).click();
  await expect(page).toHaveURL(/example-app$/);
  await expect(
    page
      .locator(".clone-card")
      .first()
      .or(page.getByText(/^No clones yet\./)),
  ).toBeVisible();
  expect(clones).toBe(0);
});
