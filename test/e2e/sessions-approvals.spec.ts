import { expect, test } from "@playwright/test";
import { newChat } from "./support/chat.ts";
import { logIn } from "./support/login.ts";
import { clickNewChat } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("an approval shows as a card in its chat, and Allow once answers the turn", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("please approve this");
  await composer.press("Control+Enter");
  const dialog = page.getByRole("region", { name: "Eva asks for permission" });
  await expect(dialog).toContainText("gh issue create");
  // While the turn waits, its running task shows under the conversation, also on a phone.
  await expect(page.getByRole("button", { name: "1 background task running" })).toBeVisible();
  // While the turn runs, Send becomes Stop at the same place, and the working line counts the time.
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send", exact: true })).toHaveCount(0);
  await expect(page.locator(".working")).toContainText(/Working · \d+ s/);
  // Eva queues a message sent during a turn, so typed text brings Send back.
  await composer.fill("one more");
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await composer.fill("");
  // On a phone, the person must see which chat waits for a decision.
  const listed = page.locator(".sidebar .list-item[aria-current='true']");
  await expect(listed.locator(".status-pill")).toHaveText("Needs you");
  // The card names what it asks, with the firm face beside it on a computer.
  await expect(dialog).toContainText("Needs you");
  await expect(dialog.getByRole("heading")).toHaveText("Eva wants to run a command");
  // The card shows the command first, and the fast model explains it with no tap (#1324).
  await expect(dialog.getByRole("tab", { name: "Command" })).toHaveAttribute("aria-selected", "true");
  await dialog.getByRole("tab", { name: "Explanation" }).click();
  await expect(dialog.getByRole("tabpanel").filter({ visible: true })).toContainText("Open a new issue on GitHub");
  const allow = dialog.getByRole("button", { name: "Allow once" });
  if (test.info().project.name === "phone") {
    // A bottom sheet with full-width buttons, in reach of the thumb.
    const box = await allow.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(36);
    expect(box?.width ?? 0).toBeGreaterThan(300);
    // The sheet does not cover the tab bar: the person can still go to another page.
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("button", { name: /^Cases/ })
      .click({ trial: true, timeout: 2_000 });
  } else {
    await expect(page.locator(".msg:has(.approval-card) .mk.e-firm")).toBeVisible();
  }
  // The request is in the chat, not in a dialog that blocks the page.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await allow.click();
  await expect(page.locator(".message.answer").first()).toContainText("The person answered: allow");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
  // The demo machine has no voice notes, so the empty box offers to set them up in place of Send.
  await expect(page.getByRole("button", { name: "Send", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Set up voice notes" })).toBeVisible();
});

test.describe("Do not ask again (#914)", () => {
  test.afterEach(async ({ page }) => {
    // "Do not ask again" saves the level Allow in the shared demo vault. Put it back for later tests.
    await page.request.put("/api/settings", { data: { outwardActions: { github: "ask" } } });
  });

  test("Do not ask again asks first, names the action, and its Settings link opens the card and keeps the request (#914)", async ({
    page,
  }) => {
    await logIn(page);
    await clickNewChat(page);
    const composer = page.getByLabel("Message").first();
    await composer.fill("please approve this");
    await composer.press("Control+Enter");
    const card = page.getByRole("region", { name: "Eva asks for permission" });
    await expect(card).toContainText("gh issue create");
    await card.getByRole("button", { name: "Do not ask again" }).click();
    const dialog = page.getByRole("dialog", { name: "Do not ask again" });
    await expect(dialog).toContainText('Eva will do the action "GitHub: issues and pull requests" with no question');
    await expect(dialog.getByRole("link", { name: "Settings" })).toHaveAttribute(
      "href",
      "#/settings/engines/outward-actions",
    );
    // Cancel changes nothing: the card still waits.
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(card).toBeVisible();
    // The Settings link opens the card, and the request stays open in its chat.
    await card.getByRole("button", { name: "Do not ask again" }).click();
    await dialog.getByRole("link", { name: "Settings" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/#\/settings\/engines\/outward-actions$/);
    await expect(page.getByRole("heading", { name: "Actions that reach other people" })).toBeVisible();
    await page.goBack();
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Do not ask again" }).click();
    await dialog.getByRole("button", { name: "Do not ask again" }).click();
    await expect(page.locator(".message.answer").first()).toContainText("The person answered: allow");
    await expect(card).toHaveCount(0);
  });

  test("Escape does not close the Do not ask again dialog while the answer travels (#914)", async ({ page }) => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/approvals/*", async (route) => {
      if (route.request().method() === "POST") await held;
      await route.continue();
    });
    await logIn(page);
    await clickNewChat(page);
    const composer = page.getByLabel("Message").first();
    await composer.fill("please approve this");
    await composer.press("Control+Enter");
    const card = page.getByRole("region", { name: "Eva asks for permission" });
    await card.getByRole("button", { name: "Do not ask again" }).click();
    const dialog = page.getByRole("dialog", { name: "Do not ask again" });
    await dialog.getByRole("button", { name: "Do not ask again" }).click();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    release();
    await expect(page.locator(".message.answer").first()).toContainText("The person answered: allow");
  });
});

test("the model's questions show as a form in the chat, and Send answers gives the picks to the turn (#544)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("please ask me");
  await composer.press("Control+Enter");
  const card = page.getByRole("region", { name: "Eva asks you a question" });
  await expect(card.getByRole("heading")).toHaveText("Eva has 2 questions");
  await expect(card).toContainText("Which format should the review take?");
  await expect(card).toContainText("A template with criteria and a score.");
  const send = card.getByRole("button", { name: "Send answers" });
  // Send waits for an answer to each question.
  await expect(send).toBeDisabled();
  await card.getByRole("radio", { name: /A form with scores/ }).check();
  await expect(send).toBeDisabled();
  await card.getByRole("checkbox", { name: "Journal" }).check();
  await card.getByRole("checkbox", { name: "Ideas" }).check();
  await expect(send).toBeEnabled();
  // Own text takes the place of the choice, so the screen never shows two answers.
  const own = card.getByRole("textbox").first();
  await own.fill("A short call");
  await expect(card.getByRole("radio", { name: /A form with scores/ })).not.toBeChecked();
  // Enter in an own-answer field sends the answers.
  await own.press("Enter");
  await expect(page.locator(".message.answer").first()).toContainText(
    'The person answered: [{"selected":[],"other":"A short call"},{"selected":[0,1]}]',
  );
  await expect(card).toHaveCount(0);
});

test("a request of another chat gets a notice that opens it, and an answer from elsewhere closes the card", async ({
  page,
}) => {
  const title = `Waiting chat (${test.info().project.name})`;
  await logIn(page);
  const waitingId = await newChat(page);
  await page.request.post(`/api/sessions/${waitingId}/rename`, { data: { title } });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
  const composer = page.getByLabel("Message").first();
  await composer.fill("please approve this");
  await composer.press("Control+Enter");
  const card = page.getByRole("region", { name: "Eva asks for permission" });
  await expect(card).toContainText(title);

  // Another chat: the card goes, and a notice names the chat that waits.
  await newChat(page);
  await expect(card).toHaveCount(0);
  const notice = page.getByRole("region", { name: "Chats that wait for you" });
  await expect(notice).toContainText(`Eva needs your permission in ${title}`);
  // The notice also shows on another page.
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Cases" }).click();
  await notice.getByRole("button", { name: `Open ${title}` }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
  await expect(card).toContainText("gh issue create");
  // Another test can leave a request of its own chat, so only this chat must leave the notice.
  await expect(notice.getByRole("button", { name: `Open ${title}` })).toHaveCount(0);

  // Telegram or the terminal answers first: the card closes here too.
  const pending = (await (await page.request.get("/api/approvals")).json()) as {
    requestId: string;
    sessionId: string;
  }[];
  const request = pending.find((entry) => entry.sessionId === waitingId);
  expect(request).toBeDefined();
  await page.request.post(`/api/approvals/${request?.requestId ?? ""}`, { data: { answer: "deny" } });
  await expect(card).toHaveCount(0);
  await expect(page.locator(".message.answer").first()).toContainText("The person answered: deny");
});
