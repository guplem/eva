import { expect, test, type Page } from "@playwright/test";
import {
  chatIdNamed,
  newAnsweredChat,
  newChat,
  sendFirstMessage,
  waitUntilIdle,
  waitUntilNewestChatSeen,
} from "./support/chat.ts";
import { ordinaryDay, showNoWidgets } from "./support/home.ts";
import { logIn } from "./support/login.ts";
import { clickNewChat, openList } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("with no engine, the home page and the New chat page say what is missing, lock the box, and unlock with no reload", async ({
  page,
}) => {
  // The demo engine has a login, so the browser plays a machine without one.
  let blocker: string | null = "engine";
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...status, chatBlocker: blocker } });
  });
  await logIn(page);
  // The blank New chat page shows the step too, with no widgets (#1037).
  await clickNewChat(page);
  await expect(page.getByRole("heading", { name: "Not ready yet" })).toBeVisible();
  await expect(page.getByText("Eva needs an AI engine before she can answer.")).toBeVisible();
  await expect(page.getByRole("group", { name: "Widgets" })).toHaveCount(0);
  await expect(page.getByLabel("Message").first()).toBeDisabled();
  await page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor").click();
  await expect(page).toHaveURL(/#\/home$/);
  await expect(page.getByText("Eva needs an AI engine before she can answer.")).toBeVisible();
  await expect(page.getByRole("group", { name: "Suggestions" })).toHaveCount(0);
  // The demo has widgets on, so the step shows in the one-line form of the day panel, above them (#972).
  await expect(page.locator(".day-panel .day-greeting")).toContainText("Not ready yet");
  await expect(page.getByRole("group", { name: "Widgets" })).toBeVisible();
  if (test.info().project.name !== "phone") {
    // The step comes first: the header slot takes its own row under it (#1007).
    const slot = page.locator(".day-greeting .widget-header");
    await expect(slot).toBeVisible();
    const step = await page.locator(".day-greeting h2").boundingBox();
    const box = await slot.boundingBox();
    expect(box?.y ?? 0).toBeGreaterThan((step?.y ?? 0) + (step?.height ?? 0));
  }
  await expect(page.getByLabel("Message").first()).toBeDisabled();
  await expect(page.getByText("Set up an AI engine to send a message.")).toBeVisible();

  await page.getByRole("button", { name: "Set up an AI engine" }).click();
  await expect(page).toHaveURL(/#\/settings\/setup\/engine$/);
  await page.goBack();
  await expect(page.getByText("Eva needs an AI engine before she can answer.")).toBeVisible();

  // The step is done elsewhere: the next status read unlocks the chat.
  blocker = null;
  await expect(page.locator(".day-panel .day-greeting")).not.toContainText("Not ready yet");
  await expect(page.getByLabel("Message").first()).toBeEnabled();
  await expect(page.getByText("Set up an AI engine to send a message.")).toHaveCount(0);
});

/** Plays a machine with no chat yet, until the page makes one. Returns the number of chats it made. */
async function hideOldChats(page: Page): Promise<() => number> {
  let made = 0;
  await page.route("**/api/sessions", async (route) => {
    if (route.request().method() === "POST") {
      made += 1;
      await route.continue();
      return;
    }
    const response = await route.fetch();
    // A refused read must stay refused, or the page skips the login.
    if (made > 0 || !response.ok()) {
      await route.fulfill({ response });
      return;
    }
    await route.fulfill({ response, json: [] });
  });
  return () => made;
}

test("with no chat yet, Chats shows the blank New chat page, and the first message makes the chat", async ({
  page,
}) => {
  const made = await hideOldChats(page);
  await logIn(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New chat");
  await expect(page.getByRole("region", { name: "New chat", exact: true }).getByLabel("Message")).toBeVisible();
  await expect(page.getByText("No chats yet.")).toHaveCount(0);
  // An open page makes no empty chat.
  expect(made()).toBe(0);

  const text = `The first message (${test.info().project.name})`;
  const composer = page.getByLabel("Message").first();
  await composer.fill(text);
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText(text);
  expect(made()).toBe(1);
  // The turn can end after the answer shows. On a phone, the list covers the chat, and a covered chat
  // marks nothing as seen. So wait for the mark before the list opens (#1105). A chat that stays unread
  // on the shared demo server makes a later test find "Chats 1 unread chat", not "Chats".
  await waitUntilNewestChatSeen(page);
  await openList(page);
  await expect(page.locator(".sidebar .list-item").first()).toHaveAttribute("aria-current", "true");
  await expect(page.locator(".sidebar .list-item").first()).not.toContainText("Unread");
});

test("with no chat yet, the first message shows while Eva works on it", async ({ page }) => {
  await hideOldChats(page);
  await logIn(page);
  const text = `The first message, please approve (${test.info().project.name})`;
  const composer = page.getByLabel("Message").first();
  await composer.fill(text);
  await composer.press("Control+Enter");
  // The approval holds the turn, so the page shows the chat before it has a stored turn.
  const dialog = page.getByRole("region", { name: "Eva asks for permission" });
  await expect(dialog).toContainText("gh issue create");
  await expect(page.locator(".message.user")).toContainText(text);
  await expect(page.getByRole("group", { name: "Suggestions" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Allow once" }).click();
  await expect(page.locator(".message.answer").first()).toContainText("The person answered");
});

test("the first message shows at once, while Eva still makes its chat", async ({ page }) => {
  await logIn(page);
  let release = (): void => undefined;
  const made = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/sessions", async (route) => {
    if (route.request().method() === "POST") await made;
    await route.fallback();
  });
  const text = `A first message that waits (${test.info().project.name})`;
  await sendFirstMessage(page, text);
  // The chat does not exist yet, so the page is still the New chat page.
  await expect(page.getByRole("region", { name: "New chat", exact: true }).locator(".message.user")).toContainText(
    text,
  );
  release();
  await expect(page.locator(".message.answer").first()).toContainText(text);
  await expect(page.locator(".message.user")).toHaveCount(1);
});

test("the answer stays after the turn ends, until the stored turn takes its place", async ({ page }) => {
  await logIn(page);
  const first = await newAnsweredChat(page, "An answer that stays");
  const chatId = await chatIdNamed(page, first);
  await waitUntilIdle(page, chatId);
  // The list brings the stored turn. Holding it keeps the moment between the turn end and the stored turn.
  let release = (): void => undefined;
  const listed = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/sessions", async (route) => {
    if (route.request().method() === "GET") await listed;
    await route.fallback();
  });
  const composer = page.getByLabel("Message").first();
  await composer.fill("A second message");
  await composer.press("Control+Enter");
  await waitUntilIdle(page, chatId);
  await expect(page.locator(".working")).toHaveCount(0);
  await expect(page.locator(".message.answer")).toHaveCount(2);
  await expect(page.locator(".message.answer").last()).toContainText("A second message");
  release();
  await expect(page.locator(".message.answer").last().getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.locator(".message.answer")).toHaveCount(2);
});

test("a message from the home page starts a chat and opens it in Chats (#1037)", async ({ page }) => {
  await logIn(page);
  await page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor").click();
  await expect(page).toHaveURL(/#\/home$/);
  const home = page.getByRole("region", { name: "Home", exact: true });
  const composer = home.getByRole("textbox", { name: "Message" });
  const text = "A short question from the home page";
  await composer.fill(text);
  await composer.press("Control+Enter");
  await expect(page).toHaveURL(/#\/chats\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^Chats/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.locator(".message.user").first()).toContainText(text);
});

test("the New chat page has no greeting and no widgets, only the suggestions and the message box (#1037, #1231)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New chat");
  const region = page.getByRole("region", { name: "New chat", exact: true });
  await expect(region.getByRole("textbox", { name: "Message" })).toBeVisible();
  await expect(region.locator(".widget-grid, .mk")).toHaveCount(0);
  await expect(region.getByRole("heading", { level: 2 })).toHaveCount(0);
  await expect(region.getByRole("group", { name: "Suggestions" })).toBeVisible();
  // The New chat page belongs to Chats, not to Eva's face.
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.locator(".main-nav-visor")).not.toHaveAttribute("aria-current", "page");
});

test("the New chat button opens the New chat page, and only the first message makes the chat", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  let made = 0;
  await page.route("**/api/sessions", async (route) => {
    if (route.request().method() === "POST") made += 1;
    await route.continue();
  });
  const chats = page.locator(".sidebar .list-item");
  const before = await chats.count();
  await clickNewChat(page);
  // The page shows only the suggestions above the message box (#1037, #1231).
  await expect(page.getByRole("group", { name: "Suggestions" })).toBeVisible();
  // A second tap leaves no empty chat either.
  await clickNewChat(page);
  await page.reload();
  await expect(page.getByRole("region", { name: "New chat", exact: true })).toBeVisible();
  expect(made).toBe(0);
  await expect(chats).toHaveCount(before);

  const composer = page.getByLabel("Message").first();
  await composer.fill(`The first message of a new chat (${test.info().project.name})`);
  await composer.press("Control+Enter");
  await expect(chats).toHaveCount(before + 1);
  await expect(chats.first()).toHaveAttribute("aria-current", "true");
  expect(made).toBe(1);
  await waitUntilNewestChatSeen(page);
});

test("a new chat greets with EVE and suggestions, and a tap on one fills the message box (#1231)", async ({ page }) => {
  // An ordinary day: a special day shows festive eyes and greeting instead.
  await page.clock.setFixedTime(ordinaryDay);
  await showNoWidgets(page);
  await logIn(page);
  await newChat(page);
  const greeting = page.locator(".new-chat");
  await expect(greeting.getByRole("heading", { level: 2 })).toHaveText(/^Good (morning|afternoon|evening)\.$/);
  await expect(greeting).toContainText("How can I help today?");
  await expect(greeting.locator(".mk.e-joy")).toBeVisible();
  const cards = page.getByRole("group", { name: "Suggestions" }).getByRole("button");
  await expect(cards.first()).toBeVisible();
  // The demo keeps the 5 defaults: the test that edits the list saves nothing on the server.
  await expect(cards).toHaveCount(5);
  // Each card is on the screen above the message box, and each is a touch target.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const box = await cards.first().boundingBox();
  const target = await page.evaluate(() =>
    Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--touch-target")),
  );
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(target);
  const edit = await page.getByRole("button", { name: "Edit the suggestions" }).boundingBox();
  expect(edit?.height ?? 0).toBeGreaterThanOrEqual(target);
  await expect(page.getByRole("button", { name: "Edit the suggestions" })).toBeVisible();

  const composer = page.getByLabel("Message").first();
  await composer.fill("Before the tap");
  const first = cards.first();
  const text = (await first.innerText()).trim();
  await first.click();
  // The text goes after the typed text, and Eva sends nothing.
  await expect(composer).toHaveValue(`Before the tap\n\n${text}`);
  await expect(composer).toBeFocused();
  await expect(page.locator(".message.user")).toHaveCount(0);
  await expect(greeting).toBeVisible();
});

test("the person edits the suggestions in Settings, and the New chat page shows them (#1231)", async ({ page }) => {
  let saved: unknown = undefined;
  let list: readonly string[] | null = null;
  // The demo server is shared, so the save stays in this page.
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() === "PUT") {
      saved = route.request().postDataJSON();
      list = (saved as { chatSuggestions: readonly string[] | null }).chatSuggestions;
      await route.fulfill({ json: { restartNeeded: false } });
      return;
    }
    const response = await route.fetch();
    const settings = (await response.json()) as { config: Record<string, unknown> };
    await route.fulfill({ response, json: { ...settings, config: { ...settings.config, chatSuggestions: list } } });
  });
  await logIn(page);
  await clickNewChat(page);
  await page.getByRole("button", { name: "Edit the suggestions" }).click();
  await expect(page).toHaveURL(/#\/settings\/personalize\/chat-suggestions$/);
  const card = page.getByRole("region", { name: "Chat suggestions" });
  await expect(card.getByRole("textbox")).toHaveCount(5);
  // The form trims each text, so the space after "Note this down:" is no unsaved change (#1402).
  await expect(card.getByRole("button", { name: "Save the list" })).toBeDisabled();
  await expect(card.getByRole("button", { name: "Use the usual ones" })).toBeDisabled();
  await card.getByRole("textbox", { name: "Suggestion 1" }).fill("Plan my morning walk");
  await card.getByRole("button", { name: "Remove suggestion 2" }).click();
  // The button goes with its row, so the focus goes to Add, which a full list had turned off.
  await expect(card.getByRole("button", { name: "Add a suggestion" })).toBeFocused();
  await expect(card.getByRole("textbox")).toHaveCount(4);
  await card.getByRole("button", { name: "Add a suggestion" }).click();
  // The new row takes the focus, so the person types at once.
  await expect(card.getByRole("textbox", { name: "Suggestion 5" })).toBeFocused();
  await page.keyboard.type("Water the plants?");
  // A list of 5 is full, so it takes no new row.
  await expect(card.getByRole("button", { name: "Add a suggestion" })).toBeDisabled();
  await card.getByRole("button", { name: "Save the list" }).click();
  await expect
    .poll(() => saved)
    .toEqual({
      chatSuggestions: [
        "Plan my morning walk",
        "Let me tell you about something that happened",
        "Note this down:",
        "What's pending?",
        "Water the plants?",
      ],
    });
  // The page reads the saved list again, so the form has no unsaved change.
  await expect(card.getByRole("button", { name: "Save the list" })).toBeDisabled();
  // The New chat page reads the list again when it opens.
  await page.evaluate(() => (window.location.hash = "#/chats/new"));
  await expect(page).toHaveURL(/#\/chats\/new$/);
  const cards = page.getByRole("group", { name: "Suggestions" }).getByRole("button");
  await expect(cards).toHaveText([
    "Plan my morning walk",
    "Let me tell you about something that happened",
    "Note this down:",
    "What's pending?",
    "Water the plants?",
  ]);

  // With no suggestion, the page offers to add some.
  await page.getByRole("button", { name: "Edit the suggestions" }).click();
  for (let left = 5; left > 0; left--) await card.getByRole("button", { name: "Remove suggestion 1" }).click();
  await card.getByRole("button", { name: "Save the list" }).click();
  await expect.poll(() => saved).toEqual({ chatSuggestions: [] });
  await expect(card.getByRole("button", { name: "Save the list" })).toBeDisabled();
  await page.evaluate(() => (window.location.hash = "#/chats/new"));
  await expect(page.getByRole("button", { name: "Add suggestions" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Suggestions" })).toHaveCount(0);

  // The usual list saves as null, so a later change of a default reaches this person too.
  await page.getByRole("button", { name: "Add suggestions" }).click();
  await card.getByRole("button", { name: "Use the usual ones" }).click();
  await card.getByRole("button", { name: "Save the list" }).click();
  await expect.poll(() => saved).toEqual({ chatSuggestions: null });
});

test("a fact that Eva still needs shows as one special suggestion, and the answer goes to Eva", async ({ page }) => {
  await page.clock.setFixedTime(ordinaryDay);
  await showNoWidgets(page);
  await logIn(page);
  await newChat(page);
  // The demo vault has no birthday yet, so Eva asks for it first.
  await page.getByRole("button", { name: "Hey Eva! I was born on…" }).click();
  const dialog = page.getByRole("dialog", { name: "Tell Eva your birthday" });
  const field = dialog.getByLabel("Your birthday");
  await expect(field).toBeFocused();
  await expect(dialog.getByRole("button", { name: "Tell Eva" })).toBeDisabled();
  await field.fill("1990-05-14");
  await dialog.getByRole("button", { name: "Tell Eva" }).click();
  await expect(page.locator(".message.answer").first()).toContainText("I was born on 1990-05-14");
});

test("a new chat does not take the person back when they opened another chat meanwhile (#1536)", async ({ page }) => {
  await logIn(page);
  const other = await newAnsweredChat(page, "A chat to read meanwhile");
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/sessions", async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  const text = `Slow to start (${test.info().project.name})`;
  await sendFirstMessage(page, text);
  await openList(page);
  await page.locator(".sidebar .list-item", { hasText: other }).click();
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText(other);
  // A second New chat page is another page, so the chat of the first one does not replace it.
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("words of the second page");
  release();
  await waitUntilIdle(page, await chatIdNamed(page, text));
  await expect(page.locator(".sidebar .list-item", { hasText: text })).toHaveCount(1);
  await expect(page).toHaveURL(/#\/chats\/new$/);
  await expect(composer).toHaveValue("words of the second page");
});
