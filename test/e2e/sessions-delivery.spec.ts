import { expect, test } from "@playwright/test";
import {
  chatIdNamed,
  newAnsweredChat,
  newChat,
  sendFirstMessage,
  waitUntilIdle,
  waitUntilNewestChatSeen,
} from "./support/chat.ts";
import { logIn } from "./support/login.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a message sent with no network stays in the chat, says so, and goes when the network comes back (#945)", async ({
  page,
}) => {
  await logIn(page);
  const chatId = await chatIdNamed(page, await newAnsweredChat(page, "Before the network drops"));
  await waitUntilIdle(page, chatId);
  let online = false;
  await page.route("**/api/sessions/*/messages", async (route) => {
    if (online) await route.fallback();
    else await route.abort("internetdisconnected");
  });
  const text = `Sent with no network (${test.info().project.name})`;
  const composer = page.getByLabel("Message").first();
  await composer.fill(text);
  await composer.press("Control+Enter");
  // The text leaves the box at once, and the bubble says what happens to it.
  await expect(composer).toHaveValue("");
  const bubble = page.locator(".msg.me", { hasText: text });
  await expect(bubble.locator(".delivery")).toContainText("Not sent, trying again");
  online = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.locator(".message.answer", { hasText: text })).toBeVisible();
  await expect(bubble.locator(".delivery")).toHaveCount(0);
  await expect(page.locator(".message.user", { hasText: text })).toHaveCount(1);
  await waitUntilIdle(page, chatId);
  await waitUntilNewestChatSeen(page);
});

test("a message whose answer got lost runs once, though the page sends it again (#945)", async ({ page }) => {
  await logIn(page);
  const chatId = await chatIdNamed(page, await newAnsweredChat(page, "Before the answer gets lost"));
  await waitUntilIdle(page, chatId);
  let lose = true;
  await page.route("**/api/sessions/*/messages", async (route) => {
    if (!lose) return route.fallback();
    lose = false;
    // Eva takes the message, and the page never hears it.
    await route.fetch();
    return route.abort("connectionreset");
  });
  const text = `An answer that got lost (${test.info().project.name})`;
  const composer = page.getByLabel("Message").first();
  await composer.fill(text);
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer", { hasText: text })).toBeVisible();
  await waitUntilIdle(page, chatId);
  // The list holds no turns (#1046): one chat's own read has them.
  const { turns } = (await (await page.request.get(`/api/sessions/${chatId}`)).json()) as {
    turns: { userText: string }[];
  };
  expect(turns.filter((turn) => turn.userText === text)).toHaveLength(1);
  await expect(page.locator(".message.user", { hasText: text })).toHaveCount(1);
  await waitUntilNewestChatSeen(page);
});

test("an unsent message stays in its chat after a reload, and goes once when the network comes back (#946)", async ({
  page,
}) => {
  await logIn(page);
  const chatId = await chatIdNamed(page, await newAnsweredChat(page, "Before the page loads anew"));
  await waitUntilIdle(page, chatId);
  let online = false;
  await page.route("**/api/sessions/*/messages", async (route) => {
    if (online) await route.fallback();
    else await route.abort("internetdisconnected");
  });
  const text = `Kept by the tab with no network (${test.info().project.name})`;
  const composer = page.getByLabel("Message").first();
  await composer.fill(text);
  await composer.press("Control+Enter");
  const bubble = page.locator(".msg.me", { hasText: text });
  await expect(bubble.locator(".delivery")).toContainText("Not sent, trying again");
  await page.reload();
  // The tab kept the message: it shows in its chat with its state, and the page tries it again.
  await expect(bubble.locator(".delivery")).toContainText("Not sent, trying again");
  online = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.locator(".message.answer", { hasText: text })).toBeVisible();
  await expect(bubble.locator(".delivery")).toHaveCount(0);
  await expect(page.locator(".message.user", { hasText: text })).toHaveCount(1);
  await waitUntilIdle(page, chatId);
  const { turns } = (await (await page.request.get(`/api/sessions/${chatId}`)).json()) as {
    turns: { userText: string }[];
  };
  expect(turns.filter((turn) => turn.userText === text)).toHaveLength(1);
  await waitUntilNewestChatSeen(page);
});

test("a message whose try runs when the page reloads, as after an update, reaches Eva once (#946)", async ({
  page,
}) => {
  // A turn that starts tells the page that Eva has the message. The test hides it, so only the try of the page counts.
  let hideTurnStarts = false;
  await page.routeWebSocket(/\/api\/events(\?devices)?$/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      if (!(hideTurnStarts && String(message).includes('"turn_started"'))) socket.send(message);
    });
  });
  await logIn(page);
  const chatId = await chatIdNamed(page, await newAnsweredChat(page, "Before the page loads anew mid try"));
  await waitUntilIdle(page, chatId);
  let hold = true;
  const sentIds: string[] = [];
  let taken: () => void = () => undefined;
  const evaTook = new Promise<void>((resolve) => {
    taken = resolve;
  });
  await page.route("**/api/sessions/*/messages", async (route) => {
    sentIds.push((route.request().postDataJSON() as { id: string }).id);
    if (!hold) return route.fallback();
    hold = false;
    // Eva takes the message, and the page reloads before it hears the answer.
    await route.fetch();
    taken();
    return undefined;
  });
  const text = `Taken by Eva just before the page loads anew (${test.info().project.name})`;
  hideTurnStarts = true;
  const composer = page.getByLabel("Message").first();
  await composer.fill(text);
  await composer.press("Control+Enter");
  await evaTook;
  await page.reload();
  await expect(page.locator(".message.answer", { hasText: text })).toBeVisible();
  await waitUntilIdle(page, chatId);
  // The page sent the message again after the reload, with the same id, and Eva ran it once.
  await expect.poll(() => sentIds.length).toBe(2);
  expect(sentIds[1]).toBe(sentIds[0]);
  const { turns } = (await (await page.request.get(`/api/sessions/${chatId}`)).json()) as {
    turns: { userText: string }[];
  };
  expect(turns.filter((turn) => turn.userText === text)).toHaveLength(1);
  await expect(page.locator(".message.user", { hasText: text })).toHaveCount(1);
  await expect(page.locator(".msg.me", { hasText: text }).locator(".delivery")).toHaveCount(0);
  await waitUntilNewestChatSeen(page);
});

test("a message sent outside the page shows while its turn runs, once, also after a reload (#804)", async ({
  page,
}) => {
  await logIn(page);
  const chatId = await newChat(page);
  const words = page.locator(".message.user");
  const card = page.getByRole("region", { name: "Eva asks for permission" });
  // A Settings card, Telegram or another tab sends it: this page did not.
  await page.request.post(`/api/sessions/${chatId}/messages`, { data: { text: "please approve the outside words" } });
  // The approval holds the turn, so the message must show before the turn ends.
  await expect(card).toBeVisible();
  await expect(words.filter({ hasText: "please approve the outside words" })).toHaveCount(1);
  await expect(words.first().locator(".who")).toHaveText("You");
  // A page that loads during the turn reads the message from the running turns.
  await page.reload();
  await expect(card).toBeVisible();
  await expect(words.filter({ hasText: "please approve the outside words" })).toHaveCount(1);
  await card.getByRole("button", { name: "Deny" }).click();
  await expect(page.locator(".message.answer").first()).toContainText("The person answered: deny");
  await expect(words).toHaveCount(1);

  // The page's own message comes back from the core too, and still shows once.
  const composer = page.getByLabel("Message").first();
  await composer.fill("please approve the page words");
  await composer.press("Control+Enter");
  await expect(card).toBeVisible();
  await expect(words.filter({ hasText: "please approve the page words" })).toHaveCount(1);
  await card.getByRole("button", { name: "Deny" }).click();
  await expect(page.locator(".message.answer")).toHaveCount(2);
  await expect(words).toHaveCount(2);
});

test("a message sent while Eva works says that it waits, and the person edits or takes it back (#1341)", async ({
  page,
}) => {
  await logIn(page);
  const chatId = await newChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("please approve this");
  await composer.press("Control+Enter");
  // The approval holds the turn, so the next message waits behind it.
  const card = page.getByRole("region", { name: "Eva asks for permission" });
  await expect(card).toBeVisible();
  const text = `Words that wait in line (${test.info().project.name})`;
  await composer.fill(text);
  await page
    .locator(".composer input[type=file]:not([accept])")
    .setInputFiles([{ name: "plan.txt", mimeType: "text/plain", buffer: Buffer.from("The plan.") }]);
  const attached = page.getByRole("list", { name: "Attached files" }).getByRole("listitem");
  await expect(attached).toHaveCount(1);
  await composer.press("Control+Enter");
  const bubble = page.locator(".msg.me", { hasText: text });
  await expect(bubble.locator(".delivery")).toContainText("Waiting for Eva to finish");

  // Edit gives the words and the file back to the box.
  await bubble.getByRole("button", { name: "Edit" }).click();
  await expect(bubble).toHaveCount(0);
  await expect(composer).toHaveValue(text);
  await expect(attached).toHaveCount(1);
  await expect(attached).toContainText("plan");

  // Cancel takes the message back for good.
  await composer.press("Control+Enter");
  await expect(bubble.locator(".delivery")).toContainText("Waiting for Eva to finish");
  await bubble.getByRole("button", { name: "Cancel" }).click();
  await expect(bubble).toHaveCount(0);
  // The page forgets it, also after a reload.
  await page.reload();
  await expect(card).toBeVisible();
  await expect(bubble).toHaveCount(0);

  // Eva can start on a message before the tap arrives: the person hears it, and the message stays.
  const kept = `Words that Eva keeps (${test.info().project.name})`;
  await composer.fill(kept);
  await composer.press("Control+Enter");
  const keptBubble = page.locator(".msg.me", { hasText: kept });
  await expect(keptBubble.locator(".delivery")).toContainText("Waiting for Eva to finish");
  await page.route("**/api/sessions/*/messages/*", (route) => route.fulfill({ json: { withdrawn: false } }));
  await keptBubble.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("alert")).toContainText("Eva already started on this message");
  await expect(keptBubble.locator(".delivery")).toContainText("Waiting for Eva to finish");
  await page.unroute("**/api/sessions/*/messages/*");

  // The label goes once Eva starts on the message.
  await card.getByRole("button", { name: "Deny" }).click();
  await expect(page.locator(".message.answer").first()).toContainText("The person answered: deny");
  await expect(page.locator(".message.answer", { hasText: kept })).toBeVisible();
  await expect(keptBubble.locator(".delivery")).toHaveCount(0);
  await waitUntilIdle(page, chatId);
  // Eva never ran the taken-back message.
  await page.reload();
  await expect(page.locator(".message.answer")).toHaveCount(2);
  await expect(page.locator(".message.user", { hasText: text })).toHaveCount(0);
});

test("Update the vault opens a chat that shows the request while Eva works, with no blink at the end (#804)", async ({
  page,
}) => {
  await page.route("**/api/vault/structure", (route) =>
    route.fulfill({ json: { current: 2, available: 3, summary: "Life folders.", canUpgrade: true } }),
  );
  await logIn(page);
  await page.goto("/#/settings/vault/vault-structure");
  await page.getByRole("region", { name: "Vault structure" }).getByRole("button", { name: "Update the vault" }).click();
  const card = page.getByRole("region", { name: "Eva asks for permission" });
  const request = page.locator(".message.user").filter({ hasText: "with the vault-upgrade skill" });
  await expect(card).toBeVisible();
  await expect(request).toHaveCount(1);
  await expect(request.locator(".who")).toHaveText("You");

  // The list brings the stored turn late: the message must stay in the gap after the turn end.
  let delayList = true;
  await page.route("**/api/sessions", async (route) => {
    if (delayList && route.request().method() === "GET") await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.fallback();
  });
  await card.getByRole("button", { name: "Deny" }).click();
  await expect(card).toHaveCount(0);
  for (let sample = 0; sample < 10; sample += 1) {
    expect(await request.count()).toBe(1);
    await page.waitForTimeout(100);
  }
  delayList = false;
  await expect(page.locator(".message.answer").first()).toContainText("The person answered: deny");
  await expect(request).toHaveCount(1);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a refused first message opens its chat, says why there, and Edit puts its text back (#945)", async ({ page }) => {
  await logIn(page);
  await page.route("**/api/sessions/*/messages", (route) =>
    route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({ error: "The chat is busy." }),
    }),
  );
  const text = `Keep this text (${test.info().project.name})`;
  await sendFirstMessage(page, text);
  // The chat exists, so the message stays in it with its state, not in the box of the New chat page.
  await expect(page).toHaveURL(/#\/chats\/(?!new$)[^/]+$/);
  const bubble = page.locator(".msg.me", { hasText: text });
  await expect(bubble.locator(".delivery")).toContainText("Not sent: The chat is busy.");
  const composer = page.getByLabel("Message").first();
  await expect(composer).toHaveValue("");
  await bubble.getByRole("button", { name: "Edit" }).click();
  await expect(composer).toHaveValue(text);
  await expect(page.locator(".message.user", { hasText: text })).toHaveCount(0);
  await composer.fill("");
});
