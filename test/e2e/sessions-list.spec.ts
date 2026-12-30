import { expect, test } from "@playwright/test";
import {
  chatIdNamed,
  newAnsweredChat,
  newChat,
  sendFirstMessage,
  waitUntilIdle,
  waitUntilNewestChatSeen,
} from "./support/chat.ts";
import { rightClickInView } from "./support/layout.ts";
import { logIn } from "./support/login.ts";
import { chatsButton, chooseFromMore, clickNewChat, openList } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Delete chat asks first, then removes the chat from the list", async ({ page }) => {
  // Both screen sizes share one demo server, so each size names its own chats.
  const title = `A chat to delete (${test.info().project.name})`;
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill(title);
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText(title);
  // The list keeps its items when it is closed on a phone, so the count needs no open list.
  const listed = page.locator(".sidebar .list-item", { hasText: title });
  await expect(listed).toHaveCount(1);
  // A chat that still works refuses a delete, and it works until the vault sync after its answer.
  await waitUntilIdle(page, await chatIdNamed(page, title));
  const deletes: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "DELETE") deletes.push(request.url());
  });

  const question = page.getByRole("dialog", { name: `Delete “${title}”?` });
  await chooseFromMore(page, "Delete chat");
  await question.getByRole("button", { name: "Keep" }).click();
  await expect(question).toHaveCount(0);
  await expect(listed).toHaveCount(1);
  expect(deletes).toEqual([]);

  await chooseFromMore(page, "Delete chat");
  await question.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(listed).toHaveCount(0);
  expect(deletes).toHaveLength(1);
});

test("Archive moves a chat to the archived list, where it opens, and Unarchive brings it back (issue 388)", async ({
  page,
}) => {
  await logIn(page);
  const title = await newAnsweredChat(page, "A chat to archive");
  const nav = page.getByRole("navigation", { name: "Chats" });
  const listed = nav.locator(".list-item", { hasText: title });
  await openList(page);
  await listed.click({ button: "right" });
  await page
    .getByRole("menu", { name: /^Actions of / })
    .getByRole("menuitem", { name: "Archive" })
    .click();
  await expect(listed).toHaveCount(0);

  // The list stays open, so a phone can archive the next chat at once.
  await nav.getByRole("button", { name: /^Archived \(/ }).click();
  await expect(nav.getByRole("heading", { name: "Archived" })).toBeVisible();
  // The heading shows the same icon as the button that opens it.
  await expect(nav.getByRole("heading", { name: "Archived" }).locator("svg.icon")).toHaveCount(1);
  await expect(listed).toHaveCount(1);
  // The search covers the archived list too.
  await nav.getByLabel("Search chats").fill("no such chat");
  await expect(listed).toHaveCount(0);
  await nav.getByLabel("Search chats").fill(title);
  await listed.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);

  await chooseFromMore(page, "Unarchive");
  await openList(page);
  await expect(listed).toHaveCount(0);
  await nav.getByRole("button", { name: "Back to the chats" }).click();
  await nav.getByLabel("Search chats").fill("");
  await expect(listed).toHaveCount(1);
});

test("Remind me later archives a chat until a time, and shows when it comes back (#1521)", async ({ page }) => {
  await logIn(page);
  const title = await newAnsweredChat(page, "A chat for another day");
  const nav = page.getByRole("navigation", { name: "Chats" });
  const listed = nav.locator(".list-item", { hasText: title });
  await openList(page);
  await listed.click({ button: "right" });
  const menu = page.getByRole("menu", { name: /^Actions of / });
  await menu.getByRole("menuitem", { name: "Remind me later" }).click();
  // The choices take the place of the menu, and Back brings it again.
  await expect(menu.getByRole("menuitem", { name: "In 30 minutes" })).toBeFocused();
  await expect(menu.getByRole("menuitem", { name: "Rename" })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "Back" }).click();
  await expect(menu.getByRole("menuitem", { name: "Remind me later" })).toBeFocused();
  // The arrow keys open and close the choices too.
  await page.keyboard.press("ArrowRight");
  await expect(menu.getByRole("menuitem", { name: "In 30 minutes" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(menu.getByRole("menuitem", { name: "Remind me later" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await menu.getByRole("menuitem", { name: "Tomorrow" }).click();
  await expect(listed).toHaveCount(0);

  await nav.getByRole("button", { name: /^Archived \(/ }).click();
  const waiting = nav.getByRole("region", { name: "Coming back" }).locator(".list-item", { hasText: title });
  await expect(waiting).toContainText("Back tomorrow at 09:00");

  // The menu of the open chat changes the time, and Eva refuses a time that passed.
  await waiting.click();
  await chooseFromMore(page, "Remind me later");
  await page
    .getByRole("menu", { name: "Chat actions" })
    .getByRole("menuitem", { name: "Pick a date and time" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Remind me later" });
  const field = dialog.getByLabel("Archive this chat until");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "More actions" })).toBeFocused();
  await chooseFromMore(page, "Remind me later");
  await page
    .getByRole("menu", { name: "Chat actions" })
    .getByRole("menuitem", { name: "Pick a date and time" })
    .click();
  await field.fill("2020-01-01T09:00");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Pick a time in the future.")).toBeVisible();
  await field.fill("2999-01-07T10:30");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await openList(page);
  await expect(waiting).toContainText("Back on Mon 7 Jan at 10:30");

  // The dialog of a chat that waits starts with its own time, so a Save with no change keeps it.
  await waiting.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Remind me later" }).click();
  await menu.getByRole("menuitem", { name: "Pick a date and time" }).click();
  await expect(field).toHaveValue("2999-01-07T10:30");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await waiting.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Unarchive" }).click();
  await expect(waiting).toHaveCount(0);
  await nav.getByRole("button", { name: "Back to the chats" }).click();
  await expect(listed).toHaveCount(1);
});

test("Remind me later at a custom time leaves the open chat (#1521)", async ({ page }) => {
  await logIn(page);
  const title = await newAnsweredChat(page, "An open chat for a later day");
  const chatId = await chatIdNamed(page, title);
  await chooseFromMore(page, "Remind me later");
  await page.getByRole("menuitem", { name: "Pick a date and time" }).click();
  const dialog = page.getByRole("dialog", { name: "Remind me later" });
  await expect(dialog).toBeVisible();
  // The dialog closes with a step back in the history, which must not open the chat again. So the check waits for it.
  await page.evaluate(() => {
    window.addEventListener("popstate", () => document.documentElement.setAttribute("data-stepped", ""), {
      once: true,
    });
  });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.locator("html[data-stepped]")).toHaveCount(1);
  await expect(dialog).toHaveCount(0);
  await expect(page).not.toHaveURL(new RegExp(chatId));
  await expect(page.getByRole("navigation", { name: "Chats" }).locator(".list-item", { hasText: title })).toHaveCount(
    0,
  );
});

test("a chat that comes first in the list does not take the page of the chat in view (#1521)", async ({ page }) => {
  test.skip(test.info().project.name === "phone", "A phone shows the list after an archive, not another chat.");
  await logIn(page);
  const older = await newAnsweredChat(page, "The one that moves up");
  const olderId = await chatIdNamed(page, older);
  const shown = await newAnsweredChat(page, "The one in view");
  await newAnsweredChat(page, "The one set aside");
  await chooseFromMore(page, "Archive");
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText(shown);
  await page.request.post(`/api/sessions/${olderId}/messages`, { data: { text: "One more thing" } });
  const first = page.getByRole("navigation", { name: "Chats" }).locator(".list-item").first();
  await expect(first).toContainText(older);
  await waitUntilIdle(page, olderId);
  await expect(heading).toHaveText(shown);
});

test("Archive of the open chat shows the list on a phone, not another chat (#1237)", async ({ page }) => {
  await logIn(page);
  const title = await newAnsweredChat(page, "An open chat that leaves");
  const nav = page.getByRole("navigation", { name: "Chats" });
  await chooseFromMore(page, "Archive");
  if (test.info().project.name === "phone") {
    await expect(page.getByRole("button", { name: "Close the list" })).toBeVisible();
    await expect(nav.getByRole("heading", { name: "Chats" })).toBeVisible();
    await expect(nav.locator(".list-item", { hasText: title })).toHaveCount(0);
    // Back closes the list, as it closes a list that the person opened.
    await page.goBack();
  } else {
    await expect(nav.locator(".list-item", { hasText: title })).toHaveCount(0);
  }
  // A computer shows the list beside the chat already, so no list opens over the page.
  await expect(page.getByRole("button", { name: "Close the list" })).toHaveCount(0);
});

test("a link to an archived chat opens it, with the archived list (issue 388)", async ({ page }) => {
  await logIn(page);
  const title = await newAnsweredChat(page, "An archived linked chat");
  const chatId = await chatIdNamed(page, title);
  const nav = page.getByRole("navigation", { name: "Chats" });
  // A phone renders no list item while its list is closed, so a count there would wait for nothing.
  await openList(page);
  // The list shows the title after the answer, so a count of 0 can only mean the archive below.
  await expect(nav.locator(".list-item", { hasText: title })).toHaveCount(1);
  await page.request.post(`/api/sessions/${chatId}/archive`, { data: { archived: true } });
  // A new hash loads no page, so the link waits until the list of this page has the archive.
  await expect(nav.locator(".list-item", { hasText: title })).toHaveCount(0);
  await page.goto(`/#/chat/${chatId}`);
  // The chat shows already, so wait until the page uses the link: its hashchange closes a phone's list.
  await expect(page).toHaveURL(new RegExp(`#/chats/${chatId}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
  await openList(page);
  await expect(nav.getByRole("heading", { name: "Archived" })).toBeVisible();
  await expect(nav.locator(".list-item", { hasText: title })).toHaveCount(1);
  // The way back changes the list, not the open chat.
  await nav.getByRole("button", { name: "Back to the chats" }).click();
  await expect(nav.getByRole("heading", { name: "Chats" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
});

test("a right click on a chat in the list shows its actions instead of the browser's menu", async ({ page }) => {
  const title = `A chat renamed from its menu (${test.info().project.name})`;
  await logIn(page);
  await newChat(page);
  await openList(page);
  // A new chat goes first in the list.
  const item = page.locator(".sidebar .chat-item").first();
  const menu = page.getByRole("menu", { name: /^Actions of / });

  const blocked = await item.evaluate((element) => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 20 });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(blocked).toBe(true);
  await expect(menu.getByRole("menuitem", { name: "Open" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(menu.getByRole("menuitem", { name: "Delete chat" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(item).toBeFocused();

  await item.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Rename", exact: true }).click();
  const field = page.getByLabel("Chat title");
  await expect(field).toBeFocused();
  await field.fill(title);
  await field.press("Enter");
  await expect(page.locator(".sidebar .chat-item", { hasText: title })).toHaveCount(1);
});

test("a long press on a chat in the list shows its actions, and the press opens nothing", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  await newChat(page);
  await openList(page);
  // The second chat, so a click that gets through would choose it.
  const item = page.locator(".sidebar .chat-item").nth(1);
  const box = await item.boundingBox();
  const at = { clientX: (box?.x ?? 0) + 20, clientY: (box?.y ?? 0) + 10, pointerType: "touch", bubbles: true };
  await item.dispatchEvent("pointerdown", at);
  const menu = page.getByRole("menu", { name: /^Actions of / });
  await expect(menu).toBeVisible();
  // The press ends in a click. That click must not choose the chat under the finger.
  await item.dispatchEvent("pointerup", at);
  await item.dispatchEvent("click", at);
  await expect(item).toHaveAttribute("aria-current", "false");
  await expect(menu).toBeVisible();

  await page.keyboard.press("Escape");
  await item.dispatchEvent("pointerdown", at);
  // A finger that moves scrolls the list, so no menu opens.
  await item.dispatchEvent("pointermove", { ...at, clientY: at.clientY + 40 });
  await page.waitForTimeout(800);
  await expect(menu).toHaveCount(0);
});

test("a chat that answers while another chat is open shows as unread until the person opens it (issue 381)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  // Both screen sizes share one demo server, so each size has its own chat.
  const message = `a slow answer on the ${test.info().project.name}`;
  const composer = page.getByLabel("Message").first();
  await composer.fill(message);
  await composer.press("Control+Enter");
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  await clickNewChat(page);
  // A phone hides the list behind its button, so the button tells that a chat waits.
  if (test.info().project.name === "phone") {
    await expect(page.getByRole("button", { name: "Show the list (unread)" })).toBeVisible();
  }
  // The main navigation counts the unread chats too (#614). Other tests share the demo, so only the words count.
  await expect(
    page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^Chats.*unread chat/ }),
  ).toBeVisible();
  await openList(page);
  const slow = page.locator(".sidebar .list-item", { hasText: message });
  await expect(slow.locator(".status-pill")).toHaveText("Unread");
  const marked = page.waitForResponse((response) => response.url().endsWith("/seen") && response.ok());
  await slow.click();
  await expect(page.locator(".message.answer").first()).toContainText(message);
  await marked;
  // The open chat hides its own mark at once. Another open chat shows what the core stored.
  await newChat(page);
  await openList(page);
  await expect(slow).toBeVisible();
  await expect(slow.locator(".status-pill")).toHaveCount(0);
});

test("a chat that works shows a breathing pill, and a ring while an answer waits too (#1583)", async ({ page }) => {
  await logIn(page);
  // Both screen sizes share one demo server, so each size has its own chat.
  const message = `water plants on the ${test.info().project.name}`;
  await sendFirstMessage(page, message);
  await expect(page.locator(".message.answer").first()).toContainText(message);
  await waitUntilNewestChatSeen(page);
  const id = page.url().replace(/^.*#\/chats\//, "");
  await clickNewChat(page);
  await waitUntilIdle(page, id);
  await page.request.post(`/api/sessions/${id}/messages`, { data: { text: "go on without end" } });
  await openList(page);
  const item = page.locator(".sidebar .list-item", { hasText: message });
  const pill = item.locator(".status-pill");
  const dotMotion = (): Promise<string> =>
    pill.evaluate((element) => getComputedStyle(element, "::before").animationName);
  try {
    await expect(pill).toHaveText("Working");
    expect(await dotMotion()).toBe("pill-breathe");
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await dotMotion()).toBe("none");

    // The person marks the answer before this turn, so the chat works and is unread.
    await rightClickInView(item);
    await page
      .getByRole("menu", { name: /^Actions of/ })
      .getByRole("menuitem", { name: "Mark as unread" })
      .click();
    await expect(pill).toHaveText("Working, unread answer");
    await expect(pill).not.toHaveCSS("box-shadow", "none");
    await expect(item).toHaveClass(/\bunread\b/);
    if (test.info().project.name === "phone") {
      await page.getByRole("button", { name: "Close the list" }).click({ position: { x: 360, y: 200 } });
      await expect(page.getByRole("button", { name: "Show the list (unread)" })).toBeVisible();
      await openList(page);
    }

    // The person reads the open chat, so the ring goes away and the work stays.
    await item.click();
    await expect(page).toHaveURL(new RegExp(`#/chats/${id}$`));
    await waitUntilNewestChatSeen(page);
    await openList(page);
    await expect(pill).toHaveText("Working");
  } finally {
    // The shared demo keeps no chat that works or is unread.
    await page.request.post(`/api/sessions/${id}/stop`, { data: {} });
    await waitUntilIdle(page, id);
    await page.request.post(`/api/sessions/${id}/seen`, { data: { turnCount: 2 } });
  }
});

test("a chat works while the Project chat that it gave work to runs, after its own answer (#1583)", async ({
  page,
}) => {
  await logIn(page);
  const message = `give work without end from the ${test.info().project.name}`;
  await sendFirstMessage(page, message);
  await expect(page.locator(".message.answer").first()).toContainText("Started the work.");
  const id = page.url().replace(/^.*#\/chats\//, "");
  // The turn of the asking chat ends here, and the work goes on.
  await waitUntilIdle(page, id);
  const sessions = (await (await page.request.get("/api/sessions")).json()) as { id: string; reportsTo: string }[];
  const work = sessions.find((session) => session.reportsTo === id)?.id ?? "";
  await openList(page);
  const pill = page.locator(".sidebar .list-item", { hasText: message }).locator(".status-pill");
  try {
    await expect(pill).toHaveText("Working");
  } finally {
    await page.request.post(`/api/sessions/${work}/stop`, { data: {} });
  }
  // The result comes back as a card, and Eva answers it.
  await expect(page.locator(".message.answer")).toHaveCount(3);
  await waitUntilIdle(page, id);
  // On a phone the list covers the chat, so the chat can show as unread.
  await expect(pill.filter({ hasText: "Working" })).toHaveCount(0);
  await page.request.post(`/api/sessions/${id}/seen`, { data: { turnCount: 2 } });
});

test("a read chat marked as unread leaves the page and shows as unread in the list (#1101)", async ({ page }) => {
  await logIn(page);
  // Both screen sizes share one demo server, so each size has its own chat.
  const message = `a reminder to read again on the ${test.info().project.name}`;
  await sendFirstMessage(page, message);
  await expect(page.locator(".message.answer").first()).toContainText(message);
  await waitUntilNewestChatSeen(page);
  const id = page.url().replace(/^.*#\/chats\//, "");

  // The menu of the open chat marks the branch on screen, and the page leaves for the New chat page.
  await chooseFromMore(page, "Mark as unread");
  await expect(page).toHaveURL(/#\/chats\/new$/);
  await expect(page.getByRole("region", { name: "New chat", exact: true })).toBeVisible();
  await openList(page);
  const item = page.locator(".sidebar .list-item", { hasText: message });
  await expect(item.locator(".status-pill")).toHaveText("Unread");
  // An unread chat has nothing left to mark.
  await rightClickInView(item);
  const listMenu = page.getByRole("menu", { name: /^Actions of/ });
  await expect(listMenu.getByRole("menuitem", { name: "Rename" })).toBeVisible();
  await expect(listMenu.getByRole("menuitem", { name: "Mark as unread" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // The person reads it, then marks it again from the list, where no chat leaves.
  await item.click();
  await waitUntilNewestChatSeen(page);
  await clickNewChat(page);
  await openList(page);
  await expect(item.locator(".status-pill")).toHaveCount(0);
  await rightClickInView(item);
  await listMenu.getByRole("menuitem", { name: "Mark as unread" }).click();
  await expect(item.locator(".status-pill")).toHaveText("Unread");
  await expect(page).toHaveURL(/#\/chats\/new$/);

  // The open chat, marked from the list, leaves too. On a phone, the list over the chat closes with it.
  await item.click();
  await waitUntilNewestChatSeen(page);
  await openList(page);
  await rightClickInView(item);
  await listMenu.getByRole("menuitem", { name: "Mark as unread" }).click();
  await expect(page).toHaveURL(/#\/chats\/new$/);
  await expect(page.getByRole("region", { name: "New chat", exact: true })).toBeVisible();
  await openList(page);
  await expect(item.locator(".status-pill")).toHaveText("Unread");

  // Mark it as seen, so the shared demo keeps no unread chat.
  await page.request.post(`/api/sessions/${id}/seen`, { data: { turnCount: 1 } });
});

test("the New chat button sits in the list header on a computer and at its foot on a phone, and the list has no model menu", async ({
  page,
}) => {
  await logIn(page);
  await newChat(page);
  await newChat(page);
  await newChat(page);
  // A short window makes the chat list longer than the screen.
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: viewport?.width ?? 1280, height: 400 });
  await openList(page);
  const button = page.getByRole("navigation", { name: "Chats" }).getByRole("button", { name: "New chat", exact: true });
  await expect(button).toBeInViewport();
  // The composer chip is the one place to pick the model.
  await expect(page.getByRole("navigation", { name: "Chats" }).getByRole("combobox")).toHaveCount(0);
  const buttonBox = await button.boundingBox();
  const firstChatBox = await page.locator(".sidebar .list-item").first().boundingBox();
  const listBox = await page.locator(".sidebar-list").boundingBox();
  if (buttonBox === null || firstChatBox === null || listBox === null)
    throw new Error("A sidebar part is not on the screen.");
  // A thumb reaches the foot of a phone screen, not its top. The list scrolls above the button.
  if (test.info().project.name === "phone") expect(buttonBox.y).toBeGreaterThanOrEqual(listBox.y + listBox.height);
  else expect(buttonBox.y).toBeLessThan(firstChatBox.y);
  // A long list scrolls. It never squeezes a chat until its text is cut.
  const cut = await page
    .locator(".sidebar .list-item")
    .evaluateAll((items) => items.filter((item) => item.scrollHeight > item.clientHeight).length);
  expect(cut).toBe(0);
});

test("a tap on Chats while a chat is open shows the list on a phone and a new chat on a computer", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const chats = page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: chatsButton });
  await chats.click();
  if (test.info().project.name === "phone") {
    await expect(page.getByRole("navigation", { name: "Chats" })).toBeVisible();
    return;
  }
  // The new chat page selects no chat in the list. The first message makes the chat.
  await expect(page.getByRole("region", { name: "New chat", exact: true })).toBeVisible();
  await expect(page.locator(".sidebar .list-item[aria-current='true']")).toHaveCount(0);
  await page.locator(".sidebar .list-item").first().click();
  await expect(page.locator(".sidebar .list-item[aria-current='true']")).toHaveCount(1);
});

test("the chat list header does not cover the search field", async ({ page }) => {
  await logIn(page);
  await openList(page);
  const header = await page.locator(".chat-list-header").boundingBox();
  const search = await page.locator(".chat-search").boundingBox();
  if (header === null || search === null) throw new Error("A sidebar part is not on the screen.");
  expect(header.y + header.height).toBeLessThanOrEqual(search.y);
});

test("the chat list shows each chat's time and last answer, and the search filters it", async ({ page }) => {
  const title = `A chat to find (${test.info().project.name})`;
  await logIn(page);
  await newChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill(title);
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText(title);
  await openList(page);
  const today = page.getByRole("region", { name: "Today" });
  const item = today.locator(".list-item[aria-current='true']");
  await expect(item.locator(".chat-item-preview")).toContainText(/Echo \d+:/);
  await expect(item.locator(".chat-item-preview")).toContainText(title);
  await expect(item.locator(".chat-item-time")).toHaveText(/^\d\d:\d\d$/);
  const search = page.getByRole("searchbox", { name: "Search chats" });
  await search.fill("no chat has this title");
  await expect(page.locator(".sidebar .list-item")).toHaveCount(0);
  await expect(page.getByText("No chat matches.")).toBeVisible();
  await search.fill("");
  await expect(page.locator(".sidebar .list-item").first()).toBeVisible();
});

test("a new chat shows at the top of a scrolled chat list", async ({ page }) => {
  await logIn(page);
  for (let count = 0; count < 8; count++) await newChat(page);
  // A short window makes the chat list longer than the screen.
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: viewport?.width ?? 1280, height: 400 });
  await openList(page);
  await page.locator(".sidebar-list").evaluate((list) => list.scrollTo({ top: list.scrollHeight }));
  // The header stays at the top of the scrolled list, so the click needs no scroll back.
  expect(await page.locator(".sidebar-list").evaluate((list) => list.scrollTop)).toBeGreaterThan(0);
  await expect(
    page.getByRole("navigation", { name: "Chats" }).getByRole("button", { name: "New chat", exact: true }),
  ).toBeInViewport();
  const chats = page.locator(".sidebar .list-item");
  const before = await chats.count();
  await page.getByRole("navigation", { name: "Chats" }).getByRole("button", { name: "New chat", exact: true }).click();
  // The open chat is empty and also named New chat. Text typed before the draft opens lands in its box and is lost.
  await expect(page).toHaveURL(/#\/chats\/new$/);
  await expect(page.locator(".sidebar .list-item[aria-current='true']")).toHaveCount(0);
  // The first message makes the chat. Each size names its own chat, on the shared demo server.
  const composer = page.getByLabel("Message").first();
  await composer.fill(`A chat at the top (${test.info().project.name})`);
  await composer.press("Control+Enter");
  // Wait until the new chat is first and selected: the list scrolls and the phone drawer closes then.
  await expect(chats).toHaveCount(before + 1);
  await expect(chats.first()).toHaveAttribute("aria-current", "true");
  await waitUntilNewestChatSeen(page);
  await openList(page);
  // The list clips its items, so the check compares with the list, not with the window.
  // A short list can cut the bottom of the chat. Its top shows that the list is not scrolled away.
  const shown = await page.locator(".sidebar-list").evaluate((list) => {
    const item = list.querySelector('.list-item[aria-current="true"]');
    if (item === null) return false;
    const listBox = list.getBoundingClientRect();
    const itemBox = item.getBoundingClientRect();
    return itemBox.top >= listBox.top && itemBox.top < listBox.bottom;
  });
  expect(shown).toBe(true);
});

test("a message in another chat does not change the open chat at #/chats, nor after a delete (#1536)", async ({
  page,
}) => {
  await logIn(page);
  const other = await newAnsweredChat(page, "A chat that gets a message");
  const otherId = await chatIdNamed(page, other);
  const open = await newAnsweredChat(page, "A chat that stays open");
  const deleted = await newAnsweredChat(page, "A chat that goes first");
  const deletedId = await chatIdNamed(page, deleted);
  await waitUntilIdle(page, deletedId);
  const heading = page.getByRole("heading", { level: 1 });
  const firstInList = page.locator(".sidebar .list-item").first();

  // The address of the deleted chat names no chat now, so the newest one takes its place.
  expect((await page.request.delete(`/api/sessions/${deletedId}`)).status()).toBe(200);
  await expect(heading).toHaveText(open);
  const composer = page.getByLabel("Message").first();
  await composer.fill("words that are not sent");
  await page.request.post(`/api/sessions/${otherId}/messages`, { data: { text: "first words from elsewhere" } });
  await expect(firstInList).toContainText(other);
  await waitUntilIdle(page, otherId);
  await expect(heading).toHaveText(open);
  await expect(composer).toHaveValue("words that are not sent");

  // An address with no chat opens the newest chat, and then stays on it.
  await page.goto("/#/chats");
  await expect(heading).toHaveText(other);
  await page.request.post(`/api/sessions/${await chatIdNamed(page, open)}/messages`, {
    data: { text: "second words from elsewhere" },
  });
  await expect(firstInList).toContainText(open);
  await expect(heading).toHaveText(other);
});
