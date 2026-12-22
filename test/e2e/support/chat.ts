import { expect, test, type Page } from "@playwright/test";
import { clickNewChat } from "./navigation.ts";

// Chats: sending a message, waiting for the demo server to settle, and reading a chat's state.

/** Opens the New chat page and sends its first message, which makes the chat. */
export async function sendFirstMessage(page: Page, text: string): Promise<void> {
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill(text);
  await composer.press("Control+Enter");
}

/** The task chip under the answer opens the tasks of that answer, also on a phone. They ended with the turn. */
export async function expectBackgroundTasks(page: Page): Promise<void> {
  if (test.info().project.name === "desktop") {
    await expect(page.getByRole("complementary", { name: "This chat" })).toContainText("No background task runs now.");
  }
  const chip = page.getByRole("button", { name: "1 background task", exact: true }).first();
  // The tasks ended, so the chip shows a check, at the right of the actions (#864).
  await expect(chip.locator("path")).toHaveAttribute("d", "M5 12.5l4.5 4.5L19 7.5");
  const copy = chip.locator("xpath=..").getByRole("button", { name: "Copy" });
  expect((await chip.boundingBox())?.x ?? 0).toBeGreaterThan((await copy.boundingBox())?.x ?? Infinity);
  await chip.click();
  const dialog = page.getByRole("dialog", { name: "Background tasks" });
  await expect(dialog).toContainText("This answer started these tasks");
  await expect(dialog).toContainText("Search the notes");
  await expect(dialog).toContainText("Ended");
  await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
}

/** Waits until the chat's turn and its vault sync are over, so a delete is not refused. */
export async function waitUntilIdle(page: Page, chatId: string): Promise<void> {
  await expect
    .poll(
      async () =>
        ((await (await page.request.get("/api/status")).json()) as { busySessionIds: string[] }).busySessionIds,
    )
    .not.toContain(chatId);
}

/**
 * Waits until the core stores each answer of the newest chat as seen. A chat that ends unread
 * renames the Chats button of every later test on the shared demo server.
 */
export async function waitUntilNewestChatSeen(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      const sessions = (await (await page.request.get("/api/sessions")).json()) as {
        createdAt: string;
        turnCount: number;
        seenTurns: number;
      }[];
      const newest = sessions.reduce((a, b) => (a.createdAt > b.createdAt ? a : b));
      return newest.turnCount > 0 && newest.turnCount === newest.seenTurns;
    })
    .toBe(true);
}

/** Waits until no chat runs a turn or a vault sync, so the work of a test does not run on into the next one. */
export async function waitUntilNoChatWorks(page: Page): Promise<void> {
  await expect
    .poll(
      async () =>
        ((await (await page.request.get("/api/status")).json()) as { busySessionIds: string[] }).busySessionIds,
    )
    .toEqual([]);
}

/**
 * The id of the chat with this title. The page shows an answer as it streams, and a chat takes its
 * title only when Eva records the turn, which a Project turn's snapshot delays (issue 523). So it waits.
 */
export async function chatIdNamed(page: Page, title: string): Promise<string> {
  let id: string | undefined;
  await expect
    .poll(
      async () => {
        const sessions = (await (await page.request.get("/api/sessions")).json()) as { id: string; title: string }[];
        id = sessions.find((session) => session.title === title)?.id;
        return id;
      },
      { message: `no chat named ${title}` },
    )
    .toBeDefined();
  return id ?? "";
}

/** A new Assistant chat with one answer. Each screen size names its own chats, on the shared demo server. */
export async function newAnsweredChat(page: Page, text: string): Promise<string> {
  const title = `${text} (${test.info().project.name})`;
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill(title);
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText(title);
  return title;
}

/**
 * Makes an empty Assistant chat, opens it, and returns its session id. The New chat button makes
 * no chat until the first message, so the request goes to the API.
 */
export async function newChat(page: Page): Promise<string> {
  const created = await page.request.post("/api/sessions", { data: { mode: "assistant" } });
  const { id } = (await created.json()) as { id: string };
  await page.goto(`/#/chat/${id}`);
  await expect(page).toHaveURL(new RegExp(`#/chats/${id}$`));
  await expect(page.locator(".sidebar .list-item").first()).toHaveAttribute("aria-current", "true");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New chat");
  return id;
}
