import { expect, test, type Page } from "@playwright/test";

/**
 * A share from the Android share menu (#1300). Android posts the share as a form to the manifest's action. A test
 * cannot open the share menu, so the page posts the same form, and the service worker takes it. When chats exist, a
 * sheet asks where the share goes: a new chat or a chat that exists (#1391).
 */

// The share does not depend on the size of the screen, so one browser run is enough.
test.beforeEach(() => {
  test.skip(test.info().project.name !== "phone");
});

/** The chats that a test made. They go after the test, so the Chats list of a later test does not hold them. */
const madeChats: string[] = [];

// Every test of the demo server shares the unsent text of a new chat, so it is empty again, also after a failure.
test.afterEach(async ({ page }) => {
  const { revision } = (await (await page.request.get("/api/unsent-texts")).json()) as { revision: number };
  await page.request.put("/api/unsent-texts/new-chat", {
    data: { text: "", keepEmpty: false, writer: "share-test", base: revision },
  });
  for (const id of madeChats.splice(0)) await page.request.delete(`/api/sessions/${id}`);
});

/** The text that the shared title, text and link give in a message box. */
const sharedText = "Example\nLook at this\nhttps://example.com/a";

/** The unsent text of a new chat that Eva keeps. Every device and every test of the demo server shares it. */
function storedNewChatText(page: Page): Promise<string> {
  return storedText(page, "new-chat");
}

/** Empties the box of a new chat, and waits until Eva keeps the empty text. */
async function emptyNewChat(page: Page): Promise<void> {
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("");
  await expect.poll(() => storedNewChatText(page)).toBe("");
}

/** Makes an Assistant chat with this title, with no turn. */
async function makeChat(page: Page, title: string): Promise<string> {
  const made = await page.request.post("/api/sessions", { data: { mode: "assistant" } });
  expect(made.ok()).toBe(true);
  const { id } = (await made.json()) as { id: string };
  madeChats.push(id);
  expect((await page.request.post(`/api/sessions/${id}/rename`, { data: { title } })).ok()).toBe(true);
  return id;
}

/** The text that Eva keeps in the box of a chat's branch. */
async function storedText(page: Page, key: string): Promise<string> {
  const stored = (await (await page.request.get("/api/unsent-texts")).json()) as {
    texts: Record<string, { text: string }>;
  };
  return stored.texts[key]?.text ?? "";
}

/** Sends a message to a chat, and waits for the answer. Gives the id that a fork at this answer needs. */
async function answeredMessage(page: Page, chatId: string, words: string): Promise<string> {
  const sent = await page.request.post(`/api/sessions/${chatId}/messages`, {
    data: { text: words, id: crypto.randomUUID() },
  });
  expect(sent.ok()).toBe(true);
  const lastMessageId = async (): Promise<string | null> => {
    const chat = (await (await page.request.get(`/api/sessions/${chatId}`)).json()) as {
      running: boolean;
      turns: { lastMessageId: string | null }[];
    };
    return chat.running ? null : (chat.turns[0]?.lastMessageId ?? null);
  };
  await expect.poll(lastMessageId).not.toBeNull();
  return (await lastMessageId()) ?? "";
}

/** Logs in, and opens the New chat page under the control of the service worker: Android posts a share only then. */
async function openApp(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByLabel(/Token/).fill("e2e-demo-token");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.goto("/#/chats/new");
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  // An earlier test can leave a text in the box of a new chat, and the share goes after it.
  await emptyNewChat(page);
}

/** Posts a share of a title, a text, a link and a photo, as Android does. */
async function share(page: Page): Promise<void> {
  await page.evaluate(() => {
    const form = document.createElement("form");
    form.method = "POST";
    form.action = "/share";
    form.enctype = "multipart/form-data";
    const field = (name: string, value: string): HTMLInputElement => {
      const input = document.createElement("input");
      input.name = name;
      input.value = value;
      return input;
    };
    const files = document.createElement("input");
    files.type = "file";
    files.name = "files";
    const transfer = new DataTransfer();
    transfer.items.add(new File(["a photo"], "shared photo.jpg", { type: "image/jpeg" }));
    files.files = transfer.files;
    form.append(field("title", "Example"), field("text", "Look at this"), field("url", "https://example.com/a"), files);
    document.body.append(form);
    form.submit();
  });
}

test("with no chat yet, a share opens a new chat with its text and its files in the message box", async ({ page }) => {
  // The demo server keeps the chats of earlier tests. This page sees none.
  await page.route("**/api/sessions", async (route) => {
    const response = await route.fetch();
    // A refused read must stay refused, or the page skips the login.
    if (route.request().method() !== "GET" || !response.ok()) await route.fulfill({ response });
    else await route.fulfill({ response, json: [] });
  });
  await openApp(page);
  // Another device typed a text in the box of a new chat. It stays, and the share goes after it.
  const { revision } = (await (await page.request.get("/api/unsent-texts")).json()) as { revision: number };
  const typed = await page.request.put("/api/unsent-texts/new-chat", {
    data: { text: "Typed before", keepEmpty: false, writer: "another-device", base: revision },
  });
  expect(typed.ok()).toBe(true);

  await share(page);

  const box = page.getByRole("textbox", { name: "Message", exact: true });
  await expect(page).toHaveURL(/\/#\/chats\/new$/);
  await expect(box).toHaveValue(`Typed before\n\n${sharedText}`);
  await expect(page.getByRole("dialog", { name: "Share with Eva" })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Attached files" })).toContainText("shared photo.jpg");
  await expect(page.getByRole("list", { name: "Where the text comes from" })).toContainText("From another app");
  // A reload does not take the share again.
  await page.reload();
  await expect(box).toHaveValue(`Typed before\n\n${sharedText}`);
  await expect(page.getByRole("list", { name: "Attached files" })).toHaveCount(0);
  expect(await page.evaluate(() => caches.has("eva-share"))).toBe(false);
});

test("a share to a new chat, picked in the sheet, fills the box of a new chat (#1391)", async ({ page }) => {
  await openApp(page);
  await makeChat(page, "Quince harvest notes");
  await share(page);

  const sheet = page.getByRole("dialog", { name: "Share with Eva" });
  await expect(sheet).toBeVisible();
  // The share waits in the cache while the sheet shows, so a reload asks again.
  await page.reload();
  await expect(sheet.getByRole("button", { name: "Quince harvest notes" })).toBeVisible();
  await sheet.getByRole("button", { name: "New chat", exact: true }).click();

  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/\/#\/chats\/new$/);
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveValue(sharedText);
  await expect(page.getByRole("list", { name: "Attached files" })).toContainText("shared photo.jpg");
  expect(await page.evaluate(() => caches.has("eva-share"))).toBe(false);
});

test("a share to a chat that exists fills that chat's box, and sends nothing (#1391)", async ({ page }) => {
  await openApp(page);
  const chatId = await makeChat(page, "Walnut grove plan");
  // The person shares from another app, after a visit to Files.
  await page.evaluate(() => {
    window.location.hash = "#/files";
  });
  await expect(page).toHaveURL(/#\/files$/);
  await share(page);

  const sheet = page.getByRole("dialog", { name: "Share with Eva" });
  const search = sheet.getByRole("searchbox", { name: "Search chats" });
  await search.fill("acorn");
  // A turn in another chat makes the page draw again, and the sheet lists that chat. The search keeps the focus, so
  // a phone keyboard stays up.
  await answeredMessage(page, await makeChat(page, "Busy acorn chat"), "count the acorn caps");
  await expect(sheet.getByRole("button", { name: /Busy acorn chat/ })).toBeVisible();
  await expect(search).toBeFocused();
  await search.fill("walnut");
  await sheet.getByRole("button", { name: "Walnut grove plan" }).click();

  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`#/chats/${chatId}$`));
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveValue(sharedText);
  await expect(page.getByRole("list", { name: "Attached files" })).toContainText("shared photo.jpg");
  await expect(page.getByRole("list", { name: "Where the text comes from" })).toContainText("From another app");
  // Eva sends nothing: the chat has no turn.
  const opened = (await (await page.request.get(`/api/sessions/${chatId}`)).json()) as { turns: unknown[] };
  expect(opened.turns).toEqual([]);
  await expect.poll(() => storedText(page, chatId)).toBe(sharedText);
  // The chat takes the place of the page that the share opened: Back leaves the chat, as in a native app.
  await page.goBack();
  await expect(page).toHaveURL(/#\/files$/);
});

test("Cancel in the sheet drops the share (#1391)", async ({ page }) => {
  await openApp(page);
  await makeChat(page, "Hazel fence repairs");
  await share(page);

  const sheet = page.getByRole("dialog", { name: "Share with Eva" });
  await sheet.getByRole("button", { name: "Cancel" }).click();

  await expect(sheet).toHaveCount(0);
  // Once the share is gone, no box can get it any more.
  await expect.poll(() => page.evaluate(() => caches.has("eva-share"))).toBe(false);
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("");
  await expect(page.getByRole("list", { name: "Attached files" })).toHaveCount(0);
  expect(await storedNewChatText(page)).toBe("");
});

test("a share to a chat with a fork fills the box of its newest branch (#1391)", async ({ page }) => {
  await openApp(page);
  const chatId = await makeChat(page, "Pebble cairn log");
  const answer = await answeredMessage(page, chatId, "count the pebble cairns");
  const forked = await page.request.post(`/api/sessions/${chatId}/fork`, { data: { atMessageId: answer } });
  expect(forked.ok()).toBe(true);
  const { session: fork } = (await forked.json()) as { session: { id: string } };
  madeChats.push(fork.id);
  // The page reads the new fork, so the sheet knows that it is the newest branch.
  await page.reload();
  await share(page);

  await page.getByRole("dialog", { name: "Share with Eva" }).getByRole("button", { name: "Pebble cairn log" }).click();

  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveValue(sharedText);
  // Each branch has its own box: the fork's box has the share, and the first branch's box has none.
  await expect.poll(() => storedText(page, fork.id)).toBe(sharedText);
  expect(await storedText(page, chatId)).toBe("");
});
