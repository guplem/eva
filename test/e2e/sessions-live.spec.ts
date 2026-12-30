import { expect, test, type WebSocketRoute } from "@playwright/test";
import { openCenter } from "./support/alerts.ts";
import { newChat, sendFirstMessage } from "./support/chat.ts";
import { routeEvents } from "./support/events.ts";
import { restingBottom } from "./support/layout.ts";
import { logIn } from "./support/login.ts";
import { chooseFromMore } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

function textEvent(sessionId: string, text: string): string {
  return JSON.stringify({ kind: "text", text, messageId: "stale", sessionId, seq: 1, at: new Date().toISOString() });
}

test("a dropped connection says Eva does not answer, and the reconnect clears a stale answer", async ({ page }) => {
  const sockets = await routeEvents(page);
  await logIn(page);
  const sessionId = await newChat(page);
  sockets.at(-1)?.send(textEvent(sessionId, "half an answer"));
  await expect(page.getByText("half an answer")).toBeVisible();

  await sockets.at(-1)?.close();
  // The visor shows the no-connection sign and a dot, not a banner that pushes the page down (#853).
  const visor = page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor");
  await expect(visor.locator(".mk.offline")).toBeVisible();
  // EVE looks worried while she does not answer.
  await expect(visor.locator(".mk.offline")).toHaveClass(/e-worry/);
  await expect(visor.locator(".nav-dot")).toBeVisible();
  await expect(visor).toHaveAccessibleName(/Eva does not answer/);
  await expect(page.locator(".notice")).toHaveCount(0);
  await expect(visor.locator(".mk.offline")).toBeHidden();
  await expect(page.getByText("half an answer")).toHaveCount(0);
});

test("Try now connects at once, before the next timed try", async ({ page }) => {
  let refuse = false;
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/api\/events(\?devices)?$/, (socket) => {
    sockets.push(socket);
    if (refuse) void socket.close();
    else socket.connectToServer();
  });
  await logIn(page);
  refuse = true;
  await sockets.at(-1)?.close();
  const visor = page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor");
  await expect(visor.locator(".mk.offline")).toBeVisible();
  // The notification center gives the reason, with the button that tries again (#853).
  await openCenter(page);
  const notice = page
    .getByRole("region", { name: "Needs you" })
    .locator(".notice")
    .filter({ hasText: "Eva does not answer." });
  await expect(notice).toContainText("Tailscale");
  // A timed try just failed, so the next one is 2 seconds away: only Try now can connect sooner.
  const dropped = sockets.length;
  await expect.poll(() => sockets.length).toBeGreaterThan(dropped);
  refuse = false;
  await notice.getByRole("button", { name: "Try now" }).click();
  await expect(visor.locator(".mk.offline")).toBeHidden({ timeout: 1_000 });
  await expect(notice).toBeHidden();
});

test("back on the page, a stale answer from before the sleep is cleared", async ({ page }) => {
  const sockets = await routeEvents(page);
  await logIn(page);
  const sessionId = await newChat(page);
  sockets.at(-1)?.send(textEvent(sessionId, "an answer from before the sleep"));
  await expect(page.getByText("an answer from before the sleep")).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText("an answer from before the sleep")).toHaveCount(0);
});

test("an answer folds its steps into one line, a tap lists them, and a tap on a stored step opens its whole input and output", async ({
  page,
}) => {
  await logIn(page);
  await newChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("Hello Eva");
  await composer.press("Control+Enter");
  const answer = page.locator(".message.answer").first();
  // Wait for the stored answer and its Retry button.
  await expect(answer.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(answer.locator(".answer-body")).toContainText(/Echo \d+: Hello Eva/);
  // The demo turn runs a task, a tool and a command before its one message. The line shows the last one.
  const toggle = answer.getByRole("button", { name: "Show 3 steps" });
  // The line is a summary of more than its last step, so a visible count says so. The text of the last step gives way.
  await expect(toggle.locator(".steps-count")).toHaveText("3 steps");
  await expect(toggle.locator(".steps-last .pill")).toHaveText("Command");
  await expect(toggle.locator(".steps-last .step-text")).toHaveText("ls");
  if (test.info().project.name === "phone") {
    // A finger needs a target of 36 px or more.
    const box = await toggle.boundingBox();
    expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(36);
  }
  await toggle.click();
  const steps = answer.getByRole("list", { name: "Steps" });
  await expect(steps.getByRole("listitem")).toHaveText([/Task\s+Search the notes/, /Grep\s+notes/, /Command\s+ls/]);
  await answer.getByRole("button", { name: "Hide 3 steps" }).click();
  await expect(steps).toHaveCount(0);
  await answer.getByRole("button", { name: "Show 3 steps" }).click();
  const step = answer.getByRole("list", { name: "Steps" }).getByRole("button", { name: /Command\s+ls/ });
  if (test.info().project.name === "phone") {
    // The list stays compact like on a computer. The rows touch, so a tap between two steps lands on one of them.
    await expect(answer.locator(".step-row")).toHaveCount(3);
    const rows = await answer
      .locator(".step-row")
      .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect()));
    for (const row of rows) {
      expect(row.height).toBeGreaterThanOrEqual(32);
      expect(row.height).toBeLessThan(44);
    }
    for (let index = 1; index < rows.length; index++) {
      expect(Math.abs((rows[index]?.top ?? 0) - (rows[index - 1]?.bottom ?? 0))).toBeLessThan(1);
    }
  }
  await step.click();
  // A stored answer keeps no details in the session list, so the dialog fetches them.
  const dialog = page.getByRole("dialog", { name: "Step: Command" });
  await expect(dialog.locator(".status-pill")).toHaveText("Done");
  // A step shows its input and output, so a computer shows it in a wide box.
  if (test.info().project.name === "desktop") expect((await dialog.boundingBox())?.width ?? 0).toBeGreaterThan(700);
  // A computer shows a centred box, and a phone a bottom sheet (issue 644).
  const gapBelow = (page.viewportSize()?.height ?? 0) - (await restingBottom(dialog));
  if (test.info().project.name === "phone") expect(gapBelow).toBeLessThan(1);
  else expect(gapBelow).toBeGreaterThanOrEqual(16);
  await expect(dialog.locator(".facts")).toContainText("The shell");
  // The input shows each field once, so the short copy of the command does not show above it.
  await expect(dialog.locator(".step-fields dt")).toHaveText(["command"]);
  await expect(dialog.locator(".step-detail pre")).toHaveText(["ls", "Journal\nNotes"]);
  await expect(dialog.locator(".step-dialog-text")).toHaveCount(0);
  await expect(dialog.locator(".step-detail").nth(0)).toHaveAttribute("open");
  await expect(dialog.locator(".step-detail").nth(1)).toHaveAttribute("open");
  await dialog.getByText("Output").click();
  await expect(dialog.locator(".step-detail").nth(1)).not.toHaveAttribute("open");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
});

test("the chat panel shows the context ring, the engine and the model, and a phone opens it from the title or the menu", async ({
  page,
}) => {
  await logIn(page);
  await newChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("Hello Eva");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText(/Echo \d+: Hello Eva/);
  if (test.info().project.name === "desktop") {
    // The title and its subtitle share one row, so the header stays low.
    const header = await page.locator(".main-header").first().boundingBox();
    expect(header?.height ?? 0).toBeLessThan(56);
    const panel = page.getByRole("complementary", { name: "This chat" });
    await expect(panel).toContainText("Claude Code");
    // The engine names its window, so the ring shows a share.
    await expect(panel).toContainText("15 of 200k tokens");
    await expect(panel.getByRole("img", { name: "0% of the context window in use" })).toBeVisible();
    // The inspector shows the details, so the menu does not offer them, and the title is no button.
    await page.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Rename", exact: true })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Chat info" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { level: 1 }).getByRole("button")).toHaveCount(0);
    await panel.getByRole("button", { name: "Fork this chat" }).click();
    await expect(panel).toContainText("1, with 1 fork");
    return;
  }
  // One row: the list button, the title with its subtitle, and the more button.
  const header = page.locator(".main-header").first();
  const rows = await header.locator(":scope > *").evaluateAll((parts) => {
    const boxes = parts.map((part) => part.getBoundingClientRect());
    return {
      count: boxes.length,
      lowestTop: Math.max(...boxes.map((box) => box.top)),
      highestBottom: Math.min(...boxes.map((box) => box.bottom)),
    };
  });
  expect(rows.count).toBe(3);
  expect(rows.lowestTop).toBeLessThan(rows.highestBottom);
  await page.getByRole("heading", { level: 1 }).getByRole("button").click();
  const sheet = page.getByRole("dialog", { name: "This chat" });
  await expect(sheet).toContainText("Assistant");
  await expect(sheet).toContainText("15 of 200k tokens");
  await expect(sheet.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  // The focus goes back to what opened the sheet.
  await expect(page.getByRole("heading", { level: 1 }).getByRole("button")).toBeFocused();
  // A tap on the scrim above the sheet closes it too.
  await chooseFromMore(page, "Chat info");
  await expect(sheet).toBeVisible();
  await page.mouse.click(20, 20);
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("button", { name: "More actions" })).toBeFocused();
});

test("a computer hides the chat details for more room, and the browser keeps the choice", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "A phone shows the details in a sheet, never in a column.");
  await logIn(page);
  const chatId = await newChat(page);
  const panel = page.getByRole("complementary", { name: "This chat" });
  await expect(panel).toBeVisible();
  await page.getByRole("button", { name: "Hide the chat details" }).click();
  await expect(panel).toHaveCount(0);
  await page.goto(`/#/chat/${chatId}`);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New chat");
  await expect(panel).toHaveCount(0);
  const show = page.getByRole("button", { name: "Show the chat details" });
  await expect(show).toHaveAttribute("aria-expanded", "false");
  await show.click();
  await expect(panel).toBeVisible();
  await expect(page.getByRole("button", { name: "Hide the chat details" })).toBeFocused();
});

test("a new message of a running turn replaces the shown one, and the older one becomes a step", async ({ page }) => {
  const sockets = await routeEvents(page);
  await logIn(page);
  const sessionId = await newChat(page);
  const body = page.locator(".message.answer > .answer-body");
  // Longer than the 200 characters that a step keeps.
  const first = `first thought ${"and more words ".repeat(20)}until the end`;
  sockets.at(-1)?.send(textEvent(sessionId, first));
  await expect(body).toHaveText(first);
  const command = { kind: "tool_started", toolUseId: "t1", name: "Bash", category: "command", summary: "ls notes" };
  sockets.at(-1)?.send(JSON.stringify({ ...command, sessionId, seq: 1, at: new Date().toISOString() }));
  sockets.at(-1)?.send(textEvent(sessionId, "second thought"));
  await expect(body).toHaveText("second thought");
  // The steps of a running turn stay folded, under one line, with the sign that Eva works below (#1535).
  const answer = page.locator(".message.answer").first();
  const toggle = answer.getByRole("button", { name: "Show 2 steps, 1 message" });
  await expect(toggle).toContainText("1 message");
  await expect(toggle.locator(".steps-last .step-text")).toHaveText("ls notes");
  await expect(answer.locator(".working")).toBeVisible();
  const steps = answer.getByRole("list", { name: "Steps" }).getByRole("listitem");
  await expect(steps).toHaveCount(0);
  // The open list shows the earlier message whole, among the other steps.
  await toggle.click();
  await expect(steps).toHaveText([`Message${first}`, /Command\s+ls notes/, "Show only the messages"]);
  await answer.getByRole("button", { name: "Show only the messages" }).click();
  await expect(steps).toHaveText([`Message${first}`, "Show the commands too"]);
  await answer.getByRole("button", { name: "Show the commands too" }).click();
  await expect(steps).toHaveCount(3);
  await expect(page.getByRole("button", { name: /Show the whole answer/ })).toHaveCount(0);
});

test("an opened step list of a running answer stays open at the turn end, and the next turn starts folded (#1535)", async ({
  page,
}) => {
  await logIn(page);
  // The approval holds the turn until the test ends it.
  await sendFirstMessage(page, "stream it");
  const live = page.locator(".msg:has(.working)");
  await live.getByRole("button", { name: "Show 3 steps" }).click();
  await expect(live.getByRole("list", { name: "Steps" })).toBeVisible();
  const composer = page.getByLabel("Message").first();
  await composer.fill("stream it again");
  await composer.press("Control+Enter");
  const allow = page
    .getByRole("region", { name: "Eva asks for permission" })
    .getByRole("button", { name: "Allow once" });
  await allow.click();
  const answers = page.locator(".message.answer");
  await expect(answers.first().getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(answers.first().getByRole("button", { name: "Hide 3 steps" })).toBeVisible();
  await expect(live.getByRole("button", { name: "Show 3 steps" })).toBeVisible();
  // A list that the person did not open stays folded at the turn end.
  await allow.click();
  await expect(answers.nth(1).getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(answers.nth(1).getByRole("button", { name: "Show 3 steps" })).toBeVisible();
});

test("an approval and a task from while the connection was down still show after the reconnect", async ({ page }) => {
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/api\/events(\?devices)?$/, (socket) => {
    const server = socket.connectToServer();
    // The first connection loses the approval and task events, as a phone does while it sleeps.
    if (sockets.length === 0) {
      server.onMessage((message) => {
        const text = String(message);
        if (!text.includes('"approval_needed"') && !text.includes('"task_changed"')) socket.send(message);
      });
    }
    sockets.push(socket);
  });
  await logIn(page);
  await newChat(page);
  await page.getByLabel("Message").first().fill("please approve this");
  await page.getByRole("button", { name: "Send", exact: true }).first().click();
  await expect
    .poll(async () => ((await (await page.request.get("/api/approvals")).json()) as unknown[]).length)
    .toBeGreaterThan(0);
  const dialog = page.getByRole("region", { name: "Eva asks for permission" });
  await expect(dialog).toHaveCount(0);
  const runningTask = page.getByRole("button", { name: "1 background task running" });
  await expect(runningTask).toHaveCount(0);

  await sockets[0]?.close();
  await expect(dialog).toContainText("gh issue create");
  await expect(runningTask).toBeVisible();
  await dialog.getByRole("button", { name: "Allow once" }).click();
  await expect(page.locator(".message.answer").first()).toContainText("The person answered: allow");
  // The task ends with its turn.
  await expect(runningTask).toHaveCount(0);
});

test("a new chat that cannot reach Eva says so, and the message closes", async ({ page }) => {
  await logIn(page);
  await page.route("**/api/sessions", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  await sendFirstMessage(page, "A chat that fails to start");
  await expect(page.getByRole("alert")).toContainText("Eva cannot be reached");
  await page.getByRole("button", { name: "Close the message" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a person who scrolled up keeps the place, and a send brings the new message into view", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill(Array.from({ length: 60 }, (_, line) => `line ${String(line)}`).join("\n"));
  await page.getByRole("button", { name: "Send", exact: true }).first().click();
  const answer = page.locator(".message.answer").first();
  await expect(answer).toContainText("line 59");
  await expect(answer).toBeInViewport();
  await expect(composer).toBeInViewport();
  await expect(answer.locator(".answer-actions")).toBeVisible();

  // The person scrolls up with the wheel while the glide of the send may still run (#943, #981). A wheel ends the
  // glide; a scrollTop set by code would not, and the glide would pull the chat down again.
  const branches = page.locator(".branches");
  const chatBox = await branches.boundingBox();
  if (chatBox === null) throw new Error("The chat must show.");
  await page.mouse.move(chatBox.x + chatBox.width / 2, chatBox.y + 40);
  await page.mouse.wheel(0, -100_000);
  // A wheel scroll can stop a few pixels short of the top, so the checks allow a small distance.
  const nearTop = 50;
  await expect.poll(() => branches.evaluate((element) => element.scrollTop)).toBeLessThan(nearTop);
  // The empty box comes in with an animation after a send. A click on a moving Send retries with a forced
  // scroll into view, and the sticky box then pulls the chat down, as no person's click does.
  await page
    .locator(".composer-box")
    .first()
    .evaluate((element) =>
      Promise.all(element.getAnimations().map((animation) => animation.finished)).then(() => undefined),
    );
  expect(await branches.evaluate((element) => element.scrollTop)).toBeLessThan(nearTop);
  await composer.fill("one more");
  await page.getByRole("button", { name: "Send", exact: true }).first().click();
  // The person's own message always goes to the top of the view (#1585).
  await expect(page.locator(".message.answer").nth(1)).toContainText("one more");
  await expect(page.locator(".message.user").nth(1)).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".message.answer").nth(1)).toBeInViewport();
});
