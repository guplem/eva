import { expect, test } from "@playwright/test";
import {
  chatIdNamed,
  expectBackgroundTasks,
  newAnsweredChat,
  waitUntilIdle,
  waitUntilNewestChatSeen,
  waitUntilNoChatWorks,
} from "./support/chat.ts";
import { logIn } from "./support/login.ts";
import { clickNewChat, openList } from "./support/navigation.ts";
import { answerInNewClone } from "./support/projects.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Assistant mode: the task dialog opens the Project chat of the work, and its result comes back as a card of the Project side (#571)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("Please give work to the example app, and report back");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText("Started the work.");
  const assistantChat = page.url();
  // The Project chat runs the work. Its first chat in a new clone can ask to trust the repository.
  await page.getByRole("button", { name: "2 background tasks", exact: true }).first().click();
  const tasksDialog = page.getByRole("dialog", { name: "Background tasks" });
  const work = tasksDialog.getByRole("listitem").filter({ hasText: "Fix the login bug." });
  // The work can end before the dialog opens: its task then says OK, since the result came back.
  await expect(work).toContainText(/Started|OK/);
  await work.getByRole("link", { name: "Open chat" }).click();
  await expect(tasksDialog).toHaveCount(0);
  await answerInNewClone(page, "Fix the login bug.");

  await page.goto(assistantChat);
  const card = page.locator(".msg", { hasText: "Eva finished the work in Example app" });
  await expect(card).toBeVisible();
  // The asking chat answers the result.
  await expect(page.locator(".message.answer").nth(2)).toContainText("The tests pass.");
  // Eva sent it, so no "You" bubble holds the raw result.
  await expect(page.locator(".message.user", { hasText: "[Project work finished" })).toHaveCount(0);
  await expect(card).toContainText("Project mode");
  await expect(card).toContainText("clone-");
  if (test.info().project.name === "desktop") await expect(card.locator(".mk")).toHaveClass(/project-eyes/);
  await expect(card).not.toContainText("The tests pass.");
  await card.getByRole("button", { name: "Show the whole result" }).click();
  await expect(card).toContainText("Request: Fix the login bug.");
  await expect(card).toContainText("The tests pass.");
  await expect(card.getByRole("button", { name: "Show the summary only" })).toBeVisible();

  // The answer that gave the work shows the work as done now.
  await page.getByRole("button", { name: "2 background tasks", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Background tasks" });
  await expect(dialog.getByRole("listitem").filter({ hasText: "Fix the login bug." })).toContainText("OK");
  await dialog.getByRole("button", { name: "Close" }).click();

  await card.getByRole("link", { name: "Open the Project chat" }).click();
  await expect(page.locator(".main-header .sub")).toContainText("Example app › clone-");
  await waitUntilNoChatWorks(page);
});

test("Assistant mode: a chat, its answer, a retry branch and the background tasks", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  await expect(page.locator(".main-header .sub")).toHaveText("Claude Code · Assistant");
  const composer = page.getByLabel("Message").first();
  await composer.fill("Hello Eva");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText(/Echo \d+: Hello Eva/);
  await expect(page.getByRole("button", { name: "Show 3 steps" }).first()).toHaveAttribute(
    "data-tooltip",
    "1 command, 1 tool",
  );
  await expectBackgroundTasks(page);

  await page.getByRole("button", { name: "Retry" }).first().click();
  // A retry of the first answer starts from the beginning: the page shows the new branch, and the start gets a switcher.
  const start = page.getByRole("group", { name: "Branches from the start" });
  await expect(start).toContainText("Fork 1 · 2 of 2");
  await expect(page.locator(".branch")).toHaveCount(1);
  await start.getByRole("button", { name: "Previous branch" }).click();
  await expect(start).toContainText("Main line · 1 of 2");

  // A computer shows the branch map beside the chat. A phone opens it from the header.
  if (test.info().project.name === "phone") {
    await expect(page.getByRole("navigation", { name: "Branch map" })).toBeHidden();
    await page.getByRole("button", { name: /^Branches, 2/ }).click();
    await page
      .getByRole("dialog", { name: "Branches" })
      .getByRole("button", { name: /Fork 1 · answer 1/ })
      .click();
    await expect(page.getByRole("dialog", { name: "Branches" })).toBeHidden();
  } else {
    await page
      .getByRole("navigation", { name: "Branch map" })
      .getByRole("button", { name: /Fork 1 · answer 1/ })
      .click();
  }
  await expect(start).toContainText("Fork 1 · 2 of 2");

  // A right click on a fork in the chat list renames it. The switcher shows the name (issue 637).
  await openList(page);
  const list = page.getByRole("navigation", { name: "Chats" });
  // Other chats of the demo can have forks too, so the toggle and the list are the open chat's.
  await list.locator('.chat-item[aria-current="true"] + .chat-forks-toggle').click();
  const branches = list.locator('.chat-item[aria-current="true"] + .chat-forks-toggle + .chat-forks');
  // The main line is a branch too, with the same menu (issue 647).
  await branches.getByRole("button", { name: /^Main line/ }).click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Delete fork" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await branches.getByRole("button", { name: /^Fork 1/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  const rename = page.getByRole("dialog", { name: "Rename Fork 1" });
  await rename.getByLabel("Fork name").fill("Second try");
  await rename.getByRole("button", { name: "Save" }).click();
  await expect(rename).toBeHidden();
  await expect(branches.getByRole("button", { name: /^Second try/ })).toBeFocused();
  await expect(start).toContainText("Second try · 2 of 2");

  if (test.info().project.name !== "phone") {
    // A right click on the head of the main line deletes it, and the fork takes its place (issue 647).
    // The chat then has no fork, so the switcher goes.
    const oldAddress = new URL(page.url()).hash;
    await page
      .getByRole("navigation", { name: "Branch map" })
      .getByRole("button", { name: /Main line · answer 1/ })
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete fork" }).click();
    await page.getByRole("dialog", { name: "Delete Main line?" }).getByRole("button", { name: "Delete" }).click();
    await expect(start).toBeHidden();
    await expect(page.getByRole("navigation", { name: "Branch map" })).toHaveCount(0);
    await expect(page.locator(".message.answer")).toHaveCount(1);
    await expect(list.locator('.chat-item[aria-current="true"]')).toHaveCount(1);
    // The address names the fork that took the place of the main line, so a reload opens it.
    await expect.poll(() => new URL(page.url()).hash).not.toBe(oldAddress);
    await page.reload();
    await expect(page.locator(".message.answer")).toHaveCount(1);
  }
});

test("a fork continues under its answer, in the same column, and the switcher goes back", async ({ page }) => {
  await logIn(page);
  const chatId = await chatIdNamed(page, await newAnsweredChat(page, "Fork in place"));
  await waitUntilIdle(page, chatId);
  // A chat with no fork looks as before: no map, no switcher, no Branches button.
  await expect(page.getByRole("navigation", { name: "Branch map" })).toHaveCount(0);
  await expect(page.getByRole("group", { name: /^Branches / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Branches, / })).toHaveCount(0);
  await page.getByRole("button", { name: "Fork", exact: true }).first().click();
  const point = page.getByRole("group", { name: "Branches after answer 1" });
  await expect(point).toContainText("Fork 1 · 2 of 2");

  const composer = page.getByLabel("Message").first();
  await composer.fill("A question for the fork");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").nth(1)).toContainText("A question for the fork");
  // The fork shows the shared answer once, then its own turn: one column, one composer.
  await expect(page.locator(".message.user")).toHaveCount(2);
  await expect(page.getByLabel("Message")).toHaveCount(1);

  // A typed message waits in its branch while the person reads another one.
  await composer.fill("Half a thought");
  await point.getByRole("button", { name: "Next branch" }).click();
  await expect(point).toContainText("Main line · 1 of 2");
  await expect(page.locator(".message.user")).toHaveCount(1);
  await point.getByRole("button", { name: "Previous branch" }).click();
  await expect(page.getByLabel("Message").first()).toHaveValue("Half a thought");
});

test("a pick of the last answer of the main line shows it, also under a fork from that answer", async ({ page }) => {
  test.skip(test.info().project.name === "phone", "A phone opens the map from the header, and other tests cover it.");
  await logIn(page);
  const chatId = await chatIdNamed(page, await newAnsweredChat(page, "Pick the main tip"));
  await waitUntilIdle(page, chatId);
  await page.getByRole("button", { name: "Fork", exact: true }).first().click();
  const point = page.getByRole("group", { name: "Branches after answer 1" });
  await expect(point).toContainText("Fork 1 · 2 of 2");
  // The fork has no turn yet, so the main line's only answer is on its path and ends the main line.
  await page
    .getByRole("navigation", { name: "Branch map" })
    .getByRole("button", { name: /Main line · answer 1/ })
    .click();
  await expect(point).toContainText("Main line · 1 of 2");
});

test("a right click on any row of the branch map gives the actions of its turn and its branch (#990)", async ({
  page,
  context,
}) => {
  test.skip(test.info().project.name === "phone", "A phone opens the map from the header, and other tests cover it.");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn(page);
  const chatId = await chatIdNamed(page, await newAnsweredChat(page, "Row menu"));
  await waitUntilIdle(page, chatId);
  const composer = page.getByLabel("Message").first();
  await composer.fill("A second question");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").nth(1)).toContainText("A second question");
  await waitUntilIdle(page, chatId);
  // The menu has Mark as unread only for a branch with no unseen answer.
  await waitUntilNewestChatSeen(page);
  await page.getByRole("button", { name: "Fork", exact: true }).first().click();
  await expect(page.getByRole("group", { name: "Branches after answer 1" })).toContainText("Fork 1 · 2 of 2");

  // The second row of the main line is no branch head, and it still has Eva's menu, not the browser's.
  const map = page.getByRole("navigation", { name: "Branch map" });
  await map.getByRole("button", { name: /Main line · answer 2/ }).click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("group", { name: "Main line · answer 2" })).toBeVisible();
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Show",
    "Copy message",
    "Retry",
    "Fork",
    "Rename",
    "Rename automatically",
    "Mark as unread",
    "Remind me later",
    "Archive fork",
    "Delete fork",
  ]);

  // Copy message copies the person's words of that turn.
  await menu.getByRole("menuitem", { name: "Copy message" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Copied." })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("A second question");

  // Fork from the map makes a new branch after that answer, as the button under the answer does.
  await map.getByRole("button", { name: /Main line · answer 2/ }).click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Fork", exact: true }).click();
  await expect(page.getByRole("group", { name: "Branches after answer 2" })).toContainText("Fork 2 · 2 of 2");
});

test("on a wide screen, the chat fills the width beside the branch map (issue 828)", async ({ page }) => {
  test.skip(
    test.info().project.name === "phone",
    "A phone shows no branch map, and its chat already fills the screen.",
  );
  await page.setViewportSize({ width: 1800, height: 900 });
  await logIn(page);
  const chatId = await chatIdNamed(page, await newAnsweredChat(page, "Wide chat"));
  await waitUntilIdle(page, chatId);
  // The client width leaves out a scrollbar, which shows when the chat grows taller than the window.
  const freeWidth = (): Promise<number> =>
    page.locator(".branches").evaluate((area) => {
      const style = getComputedStyle(area);
      const inner = area.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const map = area.querySelector(".branch-map-column");
      const mapWidth = map === null ? 0 : map.getBoundingClientRect().width + parseFloat(style.columnGap);
      return inner - mapWidth - area.querySelector(".branch")!.getBoundingClientRect().width;
    });
  // With no fork, the chat takes the whole area.
  await expect.poll(freeWidth).toBeLessThanOrEqual(2);

  await page.getByRole("button", { name: "Fork", exact: true }).first().click();
  await expect(page.locator(".branch-map-column")).toBeVisible();
  // The map takes its column, and the chat takes the rest.
  await expect.poll(freeWidth).toBeLessThanOrEqual(2);
});

test("a retry of an answer that wrote a note asks to undo it, and the undo removes the note (#525)", async ({
  page,
}) => {
  const note = `undo-${test.info().project.name}`;
  await logIn(page);
  const chatId = await chatIdNamed(page, await newAnsweredChat(page, `Please write the note ${note}`));
  await waitUntilIdle(page, chatId);
  expect((await page.request.get(`/api/files?path=Notes/${note}.md`)).status()).toBe(200);

  await page.getByRole("button", { name: "Retry" }).first().click();
  const question = page.getByRole("dialog", { name: "Undo the changes" });
  await expect(question.getByRole("heading")).toHaveText("Undo the changes of this answer?");
  await expect(question.getByRole("region", { name: "These files go back" })).toContainText(`Notes/${note}.md`);
  // The undo waits for the end of every Assistant turn, so an earlier test must be done.
  await expect
    .poll(
      async () =>
        ((await (await page.request.get("/api/status")).json()) as { busySessionIds: string[] }).busySessionIds,
    )
    .toEqual([]);
  await question.getByRole("button", { name: "Undo and retry" }).click();
  await expect(question).toBeHidden();
  await expect(page.getByRole("group", { name: "Branches from the start" })).toContainText("Fork 1");
  expect((await page.request.get(`/api/files?path=Notes/${note}.md`)).status()).toBe(404);
});

test("a retry question that loads after the person showed another branch does not open there (#990)", async ({
  page,
}) => {
  const note = `late-undo-${test.info().project.name}`;
  await logIn(page);
  const chatId = await chatIdNamed(page, await newAnsweredChat(page, `Please write the note ${note}`));
  await waitUntilIdle(page, chatId);
  // A fork of the answer gives the chat a second branch, and the page shows the fork.
  await page.getByRole("button", { name: "Fork", exact: true }).first().click();
  const point = page.getByRole("group", { name: "Branches after answer 1" });
  await expect(point).toContainText("Fork 1 · 2 of 2");
  // Eva reads the changes of the answer slowly, so the person moves on first.
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/retry-undo?*", async (route) => {
    await held;
    await route.continue();
  });
  const loaded = page.waitForResponse((response) => response.url().includes("/retry-undo?"));
  await page.getByRole("button", { name: "Retry" }).first().click();
  await point.getByRole("button", { name: "Next branch" }).click();
  await expect(point).toContainText("Main line · 1 of 2");
  release();
  // The late answer has a file to undo, so without the guard it would ask the question.
  const preview = (await (await loaded).json()) as { restore: string[] };
  expect(preview.restore).toContain(`Notes/${note}.md`);
  // A round trip of the page and two frames let it handle the late answer, so a wrong question would show by now.
  await page.evaluate(async () => {
    await fetch("/api/status");
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await expect(page.getByRole("dialog", { name: "Undo the changes" })).toHaveCount(0);
});
