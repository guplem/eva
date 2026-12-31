import { expect, test, type Locator } from "@playwright/test";
import { chatIdNamed, newAnsweredChat, newChat, waitUntilIdle } from "./support/chat.ts";
import { logIn, token } from "./support/login.ts";
import { chooseFromMore, clickNewChat, openList, openSettings } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a new chat from a summary starts with the summary to edit, and each chat links to the other (#522)", async ({
  page,
}) => {
  await logIn(page);
  const title = await newAnsweredChat(page, "A chat to summarize");
  await waitUntilIdle(page, await chatIdNamed(page, title));
  const question = page.getByRole("dialog", { name: "Compact: start a new chat from a summary?" });
  await chooseFromMore(page, "Compact: start a new chat from a summary");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);

  await chooseFromMore(page, "Compact: start a new chat from a summary");
  await question.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${title} (continued)`);
  // The summary waits in the box: nothing runs until the person sends it.
  const composer = page.getByLabel("Message").first();
  await expect(composer).toHaveValue(/Goal: the demo summary\./);
  await expect(page.locator(".message.answer")).toHaveCount(0);
  // A summary that the person clears stays cleared when the chat opens again.
  await composer.fill("");

  const details = async (): Promise<Locator> => {
    if (test.info().project.name === "desktop") return page.getByRole("complementary", { name: "This chat" });
    await page.getByRole("heading", { level: 1 }).getByRole("button").click();
    return page.getByRole("dialog", { name: "This chat" });
  };
  await (await details()).getByRole("link", { name: title }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
  await (await details()).getByRole("link", { name: `${title} (continued)` }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${title} (continued)`);
  await expect(page.getByLabel("Message").first()).toHaveValue("");
});

test("Rename automatically names the chat and a fork from their turns (#996)", async ({ page }) => {
  await logIn(page);
  const chatId = await chatIdNamed(page, await newAnsweredChat(page, "Quokka habitat survey"));
  await waitUntilIdle(page, chatId);
  await chooseFromMore(page, "Rename automatically");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kestrel field notes");

  await page.getByRole("button", { name: "Fork", exact: true }).first().click();
  const switcher = page.getByRole("group", { name: "Branches after answer 1" });
  await expect(switcher).toContainText("Fork 1 · 2 of 2");
  // A fork with no turn of its own has no row in the branch map, so its menu opens from the chat list.
  await openList(page);
  const list = page.getByRole("navigation", { name: "Chats" });
  await list.locator('.chat-item[aria-current="true"] + .chat-forks-toggle').click();
  const branches = list.locator('.chat-item[aria-current="true"] + .chat-forks-toggle + .chat-forks');
  await branches.getByRole("button", { name: /^Fork 1/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename automatically" }).click();
  await expect(branches.getByRole("button", { name: /^Kestrel field notes/ })).toBeVisible();
});

test("a chat that nearly fills its window offers to compact itself, and Not now keeps it quiet (#969)", async ({
  page,
}) => {
  await logIn(page);
  const title = await newAnsweredChat(page, "A crowded chat");
  await waitUntilIdle(page, await chatIdNamed(page, title));
  const notice = page.getByText("This chat is 82% full.");
  await expect(notice).toBeVisible();

  // The button asks the same question as the menu item.
  await page.getByRole("button", { name: "Compact", exact: true }).click();
  const question = page.getByRole("dialog", { name: "Compact: start a new chat from a summary?" });
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);

  await page.getByRole("button", { name: "Not now" }).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  // The answer first: the notice reads the turns, so an empty page would hide it for the wrong reason.
  await expect(page.locator(".message.answer").first()).toContainText(title);
  await expect(notice).toHaveCount(0);

  // A fork of a full chat is just as full: it carries the turns of its parent on its path.
  await page.getByRole("button", { name: "Fork", exact: true }).first().click();
  await expect(notice).toBeVisible();

  // A chat that uses almost none of its window never offers.
  await newAnsweredChat(page, "A roomy chat");
  await expect(page.getByText("% full.")).toHaveCount(0);
});

test("the chat details list the context, and a tap shows a part's whole text (issue 700)", async ({ page }) => {
  await logIn(page);
  await newAnsweredChat(page, "Context of a chat");
  let details = page.getByRole("complementary", { name: "This chat" });
  if (test.info().project.name !== "desktop") {
    await page.getByRole("heading", { level: 1 }).getByRole("button").click();
    details = page.getByRole("dialog", { name: "This chat" });
  }
  const prompt = details.getByRole("region", { name: "System prompt" });
  await expect(prompt.getByRole("button", { name: "Eva's prompt" })).toBeVisible();
  // A CLAUDE.md in a folder above the demo vault would hide its AGENTS.md, so the test names no file.
  await expect(details.getByRole("region", { name: "Instruction files" })).toBeVisible();
  await prompt.getByRole("button", { name: "Your rules for Eva" }).click();
  const part = page.getByRole("dialog", { name: "Your rules for Eva" });
  await expect(part).toContainText("# You are Eva");
  // A part is a file to read, so a computer shows it in a wide box, not a narrow one.
  if (test.info().project.name === "desktop") expect((await part.boundingBox())?.width ?? 0).toBeGreaterThan(700);
  await part.getByRole("button", { name: "Close" }).click();
  await expect(part).toHaveCount(0);

  // A text that scrolls is a stop of Tab, so the arrow keys can move it.
  await prompt.getByRole("button", { name: "Eva's prompt" }).click();
  const long = page.getByRole("dialog", { name: "Eva's prompt" });
  await long.getByRole("button", { name: "Copy" }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(long.locator("pre")).toBeFocused();
});

test("the address #/chat/<id> opens that Assistant chat, as a link from Telegram does", async ({ page }) => {
  await logIn(page);
  const first = await newAnsweredChat(page, "First linked chat");
  const second = await newAnsweredChat(page, "Second linked chat");
  await page.goto(`/#/chat/${await chatIdNamed(page, first)}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(first);

  // The link opens once: the person's own choice then stays, also after another screen.
  await openList(page);
  await page.locator(".sidebar .list-item", { hasText: second }).click();
  await openSettings(page);
  await page.getByRole("button", { name: "Chats" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(second);
  await expect(page).toHaveURL(new RegExp(`#/chats/${await chatIdNamed(page, second)}$`));
});

test("a link opened before the login opens its chat after the login", async ({ page }) => {
  await logIn(page);
  const linked = await newAnsweredChat(page, "Linked before login");
  await newAnsweredChat(page, "Newer chat");
  const chatId = await chatIdNamed(page, linked);
  await openSettings(page, "Devices");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Log out of this browser" }).click();

  await page.goto(`/#/chat/${chatId}`);
  await page.getByLabel(/Token/).fill(token);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(linked);
});

test("on a computer, a chat that opens gives the focus to its message box, so the person types at once", async ({
  page,
}) => {
  await logIn(page);
  const first = await newAnsweredChat(page, "First focused chat");
  await newAnsweredChat(page, "Second focused chat");
  await openList(page);
  await page.locator(".sidebar .list-item", { hasText: first }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(first);
  await expect(page.getByLabel("Message").first()).toBeFocused();

  await clickNewChat(page);
  await expect(page.getByLabel("Message").first()).toBeFocused();
});

test("a link to a deleted chat says so", async ({ page }) => {
  await logIn(page);
  const title = await newAnsweredChat(page, "A chat that goes");
  const chatId = await chatIdNamed(page, title);
  await waitUntilIdle(page, chatId);
  expect((await page.request.delete(`/api/sessions/${chatId}`)).status()).toBe(200);
  // The page learns of the delete over its socket. A link that comes first finds the chat in the old list and opens it.
  await expect(page.locator(".sidebar .list-item", { hasText: title })).toHaveCount(0);
  await page.goto(`/#/chat/${chatId}`);
  await expect(page.getByRole("alert")).toContainText("That chat no longer exists.");
  expect(new URL(page.url()).hash).toBe("#/chats");
});

test("a chat gets a new title in the header and the list, and Escape keeps the old one (issue 46)", async ({
  page,
}) => {
  await logIn(page);
  await newChat(page);

  // The new title goes in a dialog, so the header keeps the old title meanwhile.
  const rename = page.getByRole("dialog", { name: "Rename chat" });
  await chooseFromMore(page, "Rename");
  await expect(rename).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New chat");
  await page.getByLabel("Chat title").fill("Draft");
  await page.getByLabel("Chat title").press("Escape");
  // A changed title asks first. Escape closes only the question, so the rename stays open.
  const question = page.getByRole("dialog", { name: "Unsaved changes" });
  await expect(question).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(page.getByLabel("Chat title")).toHaveValue("Draft");
  await page.getByLabel("Chat title").press("Escape");
  await question.getByRole("button", { name: "Discard and close" }).click();
  await expect(rename).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New chat");

  await chooseFromMore(page, "Rename");
  await rename.getByRole("button", { name: "Cancel" }).click();
  await expect(rename).toHaveCount(0);

  await chooseFromMore(page, "Rename");
  // The field is selected, so typing replaces the old title.
  await page.getByLabel("Chat title").pressSequentially("Trip");
  await expect(page.getByLabel("Chat title")).toHaveValue("Trip");
  if (test.info().project.name === "phone") {
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  }
  await page.getByLabel("Chat title").fill("Trip plans");
  await page.getByLabel("Chat title").press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Trip plans");
  await openList(page);
  await expect(page.locator(".list-item[aria-current='true']")).toContainText("Trip plans");

  // A rename in Telegram or the terminal reaches the page through the event stream.
  const sessions = (await (await page.request.get("/api/sessions")).json()) as { id: string; title: string }[];
  const chat = sessions.find((session) => session.title === "Trip plans");
  expect(chat).toBeDefined();
  await page.request.post(`/api/sessions/${chat?.id ?? ""}/rename`, { data: { title: "Rome in May" } });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Rome in May");
});
