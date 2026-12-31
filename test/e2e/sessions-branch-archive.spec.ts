import { expect, test, type Page } from "@playwright/test";
import { chatIdNamed, newAnsweredChat, waitUntilIdle } from "./support/chat.ts";
import { logIn } from "./support/login.ts";
import { chooseFromMore, openList } from "./support/navigation.ts";

/** Waits for the stored answers of a branch. A branch is also idle just before its turn starts. */
async function waitUntilAnswered(page: Page, sessionId: string, count: number): Promise<void> {
  await expect
    .poll(async () => {
      const session = (await (await page.request.get(`/api/sessions/${sessionId}`)).json()) as { turns: unknown[] };
      return session.turns.length;
    })
    .toBe(count);
  await waitUntilIdle(page, sessionId);
}

/** Opens a chat with the main line and two forks of its answer, each with its own answer. The second fork shows. */
async function openChatWithForks(
  page: Page,
  title: string,
): Promise<{ title: string; chatId: string; forkIds: string[] }> {
  const shownTitle = await newAnsweredChat(page, title);
  const chatId = await chatIdNamed(page, shownTitle);
  await waitUntilIdle(page, chatId);
  const chat = (await (await page.request.get(`/api/sessions/${chatId}`)).json()) as {
    turns: { lastMessageId: string }[];
  };
  const forkIds: string[] = [];
  for (const text of ["The first way", "The second way"]) {
    const forked = await page.request.post(`/api/sessions/${chatId}/fork`, {
      data: { atMessageId: chat.turns[0]!.lastMessageId },
    });
    const { id } = ((await forked.json()) as { session: { id: string } }).session;
    await page.request.post(`/api/sessions/${id}/messages`, { data: { text } });
    await waitUntilAnswered(page, id, 1);
    forkIds.push(id);
  }
  await page.goto(`/#/chats/${chatId}`);
  await page.reload();
  await expect(page.getByRole("group", { name: "Branches after answer 1" })).toContainText("Fork 2 · 3 of 3");
  return { title: shownTitle, chatId, forkIds };
}

test("Archive of a fork in view keeps the other branches, and the fork gets a row in Archived (#1589)", async ({
  page,
}) => {
  await logIn(page);
  const { title, chatId } = await openChatWithForks(page, "Two ways to go");
  const nav = page.getByRole("navigation", { name: "Chats" });
  const listed = nav.locator(".list-item", { hasText: title });
  const point = page.getByRole("group", { name: "Branches after answer 1" });

  await chooseFromMore(page, "Archive fork");
  // A phone shows the list, as after the archive of a chat. The page behind it shows another branch.
  if (test.info().project.name === "phone")
    await expect(page.getByRole("button", { name: "Close the list" })).toBeVisible();
  await expect(point).toContainText("Fork 1 · 2 of 3");
  await openList(page);
  await expect(listed).toHaveCount(1);
  await listed.locator("xpath=following-sibling::button[1]").click();
  await expect(nav.locator(".chat-fork .chat-item-title")).toHaveText(["Main line", "Fork 1"]);

  await nav.getByRole("button", { name: /^Archived \(/ }).click();
  const row = nav.locator(".list-item", { hasText: title });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Fork 2");
  await row.click();
  await expect(point).toContainText("Fork 2 (archived) · 3 of 3");
  if (test.info().project.name !== "phone") {
    await expect(row).toHaveAttribute("aria-current", "true");
    await expect(page.getByRole("navigation", { name: "Branch map" }).getByText("Archived")).toHaveCount(1);
  }

  await chooseFromMore(page, "Unarchive fork");
  await expect(point).toContainText("Fork 2 · 3 of 3");
  await openList(page);
  await expect(row).toHaveCount(0);
  await page.request.delete(`/api/sessions/${chatId}`);
});

test("on a phone, an archive in the sheet of the branch map closes the sheet and shows the list (#1589)", async ({
  page,
}) => {
  test.skip(test.info().project.name !== "phone", "Only a phone has the sheet.");
  await logIn(page);
  const { title, chatId } = await openChatWithForks(page, "Archive in the sheet");
  const sheet = page.getByRole("dialog", { name: "Branches" });
  const closeList = page.getByRole("button", { name: "Close the list" });
  const listed = page.getByRole("navigation", { name: "Chats" }).locator(".list-item", { hasText: title });
  const archiveInSheet = async (row: RegExp, item: string): Promise<void> => {
    await page.getByRole("button", { name: /^Branches, 3/ }).click();
    await sheet.getByRole("button", { name: row }).click({ button: "right" });
    await page.getByRole("menuitem", { name: item, exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await expect(closeList).toBeVisible();
  };
  await archiveInSheet(/Fork 2 · answer 2/, "Archive fork");
  await expect(listed).toHaveCount(1);
  // One Back closes the list, and the chat shows a branch that is in the list.
  await page.goBack();
  await expect(closeList).toHaveCount(0);
  const point = page.getByRole("group", { name: "Branches after answer 1" });
  await expect(point).toContainText("Fork 1 · 2 of 3");
  await archiveInSheet(/Fork 1 · answer 2/, "Archive fork");
  await page.goBack();
  await expect(point).toContainText("Main line · 1 of 3");
  // The last branch in the list takes the chat along.
  await archiveInSheet(/Main line · answer 1/, "Archive");
  await expect(listed).toHaveCount(0);
  await expect(page).not.toHaveURL(new RegExp(chatId));
  await page.request.delete(`/api/sessions/${chatId}`);
});

test("a chat with an archived main line stays in the list and opens on a fork, and the last branch takes it along (#1589)", async ({
  page,
}) => {
  await logIn(page);
  const { title, chatId, forkIds } = await openChatWithForks(page, "Without the main line");
  const nav = page.getByRole("navigation", { name: "Chats" });
  const listed = nav.locator(".list-item:not(.chat-fork)", { hasText: title });
  await openList(page);
  await listed.locator("xpath=following-sibling::button[1]").click();
  for (const name of [/^Main line/, /^Fork 2/]) {
    await nav.locator(".chat-fork").filter({ hasText: name }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Archive fork" }).click();
  }
  // One branch is left, so the chat lists no branches, and its last message is the one of that branch.
  await expect(nav.locator(".chat-fork")).toHaveCount(0);
  await expect(listed).toContainText("The first way");
  await page.reload();
  await expect(page.getByRole("group", { name: "Branches after answer 1" })).toContainText("Fork 1 · 2 of 3");

  await chooseFromMore(page, "Archive");
  await openList(page);
  await expect(listed).toHaveCount(0);
  await nav.getByRole("button", { name: /^Archived \(/ }).click();
  // The chat, and the two branches that were archived alone.
  await expect(listed).toHaveCount(3);

  // A message in one archived branch brings back only that branch.
  await page.request.post(`/api/sessions/${forkIds[1]!}/messages`, { data: { text: "One more thing" } });
  await waitUntilAnswered(page, forkIds[1]!, 2);
  await expect(listed).toHaveCount(2);
  await nav.getByRole("button", { name: "Back to the chats" }).click();
  await expect(listed).toHaveCount(1);
  // An unread chat would rename the Chats button of the later tests.
  await page.request.delete(`/api/sessions/${chatId}`);
});
