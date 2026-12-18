import { expect, test, type Locator, type Page, type Route, type WebSocketRoute } from "@playwright/test";
import { readFileSync } from "node:fs";

const token = "e2e-demo-token";
const vaultPassword = "a long demo password";
/** The Projects button. A Project chat of another test can add its unread count to the name. */
const projectsButton = /^Projects(?: \d+ unread chats?)?$/;
/** The Chats button. A chat of another test can add its unread count to the name. */
const chatsButton = /^Chats(?: \d+ unread chats?)?$/;

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

/** A day with no special day, so the greeting and the faces are the usual ones. */
const ordinaryDay = new Date("2026-07-15T12:00:00");

async function logIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByLabel(/Token/).fill(token);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
}

/** Opens the Schedules page. A phone has no Schedules tab by default (#1034), so it opens the address there. */
async function openSchedules(page: Page): Promise<void> {
  if (test.info().project.name === "phone") await page.goto("/#/schedules");
  else await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Schedules" }).click();
}

/** Opens the list where a button hides it, such as on a phone. */
async function openList(page: Page): Promise<void> {
  const menu = page.getByRole("button", { name: "Show the list" });
  if (test.info().project.name !== "phone") {
    if (await menu.isVisible()) await menu.click();
    return;
  }
  const close = page.getByRole("button", { name: "Close the list" });
  // Just after a page change, the button can be missing for a moment, and a late hashchange closes the list.
  await expect(async () => {
    if (!(await close.isVisible())) await menu.click({ timeout: 2_000 });
    await expect(close).toBeVisible({ timeout: 2_000 });
  }).toPass();
}

/**
 * Plays a person with no widget on. The demo has widgets on, so its home page is the day panel,
 * which shows no suggestions (#972).
 */
async function showNoWidgets(page: Page): Promise<void> {
  await page.route("**/api/widgets/frames", async (route) => {
    await route.fulfill({ json: [] });
  });
}

/** Opens the New chat page with the New chat button. The first message makes the chat. */
async function clickNewChat(page: Page): Promise<void> {
  await openList(page);
  await page.getByRole("navigation", { name: "Chats" }).getByRole("button", { name: "New chat", exact: true }).click();
  // The page has an address, so Back from another page and a reload keep it.
  await expect(page).toHaveURL(/#\/chats\/new$/);
  await expect(page.getByRole("region", { name: "New chat", exact: true })).toBeVisible();
  await expect(page.locator(".sidebar .list-item[aria-current='true']")).toHaveCount(0);
}

/** Opens the New chat page and sends its first message, which makes the chat. */
async function sendFirstMessage(page: Page, text: string): Promise<void> {
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill(text);
  await composer.press("Control+Enter");
}

/**
 * A card of the project list. The home page and the Needs you card of the list name the same projects
 * in their chat rows and their timeline (#840).
 */
function projectCard(page: Page, name: RegExp): Locator {
  return page.getByRole("navigation", { name: "Projects" }).locator("button.project-card").filter({ hasText: name });
}

/**
 * Opens Projects and waits for its list. With no project open, the list shows with no menu tap on
 * both sizes. openList would race: the menu button of the page before can still show for a moment.
 */
async function openProjects(page: Page): Promise<void> {
  const button = page.getByRole("button", { name: projectsButton });
  await button.click();
  // Projects reopens the page that the person left, such as a project (#1206). A tap on the open entry opens the list.
  await expect(page).toHaveURL(/#\/projects(\/|$)/);
  if (!page.url().endsWith("#/projects")) await button.click();
  await expect(page).toHaveURL(/#\/projects$/);
  await expect(page.getByRole("navigation", { name: "Projects" })).toBeVisible();
}

/** Turns on the Paused and Closed chips: with Active, every status shows (#889). */
async function showEveryStatus(page: Page): Promise<void> {
  const status = page.getByRole("group", { name: "Status", exact: true });
  for (const name of ["Paused", "Closed"]) await status.getByRole("button", { name }).click();
}

/**
 * Waits for the answer to a first message in a new clone, and denies the trust question if it comes.
 * Only the first chat in a clone asks; both screen sizes share one demo server. The live answer card
 * shows at once, so wait for the text of the answer, not for its card: an open question stops the turn.
 */
async function answerInNewClone(page: Page, text: string): Promise<void> {
  const answer = page.locator(".message.answer").filter({ hasText: text }).first();
  const trustQuestion = page.getByRole("region", { name: "Eva asks for permission" });
  await expect(answer.or(trustQuestion)).toBeVisible();
  if (await trustQuestion.isVisible()) {
    await expect(trustQuestion).toContainText("Trust this repository");
    await trustQuestion.getByRole("button", { name: "Deny" }).click();
  }
  await expect(answer).toBeVisible();
}

/** Opens the page of the Example app project in Project mode. */
async function openExampleApp(page: Page): Promise<void> {
  await openProjects(page);
  await page.getByLabel("Search projects").fill("example");
  await projectCard(page, /Example app/).click();
  await expect(page.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
}

/**
 * Starts a Project chat with "New chat" on the project page, and gives the name of its clone. Eva
 * picks the clone: a free one, or a new one (issue 521).
 */
async function newProjectChat(page: Page): Promise<string> {
  const created = page.waitForResponse(
    (response) => response.url().endsWith("/api/sessions") && response.request().method() === "POST",
  );
  // The header's own menu: the title of an open chat is a "New chat" button inside the heading.
  await page.locator(".main-header > .more-picker > button").filter({ hasText: "New chat" }).click();
  // "New chat" asks for the kind of chat (issue 657).
  await page.getByRole("menuitem", { name: "In a clone" }).click();
  const clone = ((await (await created).json()) as { clone: string }).clone;
  await expect(page.getByText("Project mode")).toBeVisible();
  return clone;
}

/** Clones every repository of the project with "New clone", and gives the card of the new clone. */
async function newCloneCard(page: Page): Promise<Locator> {
  const cards = page.locator(".clone-card");
  // The clones load after the page opens, so wait for the cards or for the empty text first.
  await expect(cards.first().or(page.locator("main").getByText(/^No clones yet\./))).toBeVisible();
  const before = await cards.count();
  const created = page.waitForResponse(
    (response) => response.url().endsWith("/clones") && response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "New clone" }).click();
  const name = ((await (await created).json()) as { name: string }).name;
  await expect(cards).toHaveCount(before + 1);
  // Not the last card: a new clone takes the first free number, which a deleted clone leaves.
  return page.getByRole("region", { name: `Clone ${name}` });
}

/**
 * Right-clicks an element after it scrolls into view. A scroll event comes a frame later, and a scroll
 * closes an open context menu, so the click waits for that frame.
 */
async function rightClickInView(locator: Locator): Promise<void> {
  await locator.scrollIntoViewIfNeeded();
  await locator.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  await locator.click({ button: "right" });
}

/** The bottom edge of a dialog after it slides or grows in, so a test measures where it rests. */
async function restingBottom(dialog: Locator): Promise<number> {
  await dialog.evaluate((element) =>
    Promise.all(element.getAnimations().map((animation) => animation.finished)).then(() => undefined),
  );
  const box = await dialog.boundingBox();
  return (box?.y ?? 0) + (box?.height ?? 0);
}

/**
 * The height that a finger can tap on each element: its box, and the `::after` of an invisible tap
 * margin, which can reach past the box. A pseudo-element has no box of its own, so its computed style gives it.
 */
async function tapHeights(locator: Locator): Promise<number[]> {
  return locator.evaluateAll((elements) =>
    elements.map((element) => {
      const box = element.getBoundingClientRect();
      const margin = getComputedStyle(element, "::after");
      const holdsMargin =
        margin.content !== "none" &&
        margin.position === "absolute" &&
        margin.pointerEvents !== "none" &&
        getComputedStyle(element).position !== "static";
      if (!holdsMargin) return box.height;
      // An absolute `::after` starts at the padding box, inside the border.
      const top = element.clientTop + parseFloat(margin.top);
      const bottom = top + parseFloat(margin.height);
      return Math.max(box.height, bottom) - Math.min(0, top);
    }),
  );
}

/**
 * Checks that each pill is smaller than 36 px, and that a tap 1 px inside the top or the bottom
 * edge of its 36 px target reaches it. The taps are at the left, the middle and the right of the
 * pill, because another pill's margin can cover only the columns that the two share.
 */
async function expectSmallPills(pills: Locator): Promise<void> {
  const found = await pills.evaluateAll((elements) =>
    elements.map((element) => {
      element.scrollIntoView({ block: "center" });
      const box = element.getBoundingClientRect();
      const middle = box.top + box.height / 2;
      // The margin starts inside the 1 px border, at the sides too.
      const hits = [box.left + 2, box.left + box.width / 2, box.right - 2].flatMap((x) =>
        [middle - 17, middle + 17].map((y) => document.elementFromPoint(x, y)?.closest("button")),
      );
      return { name: element.textContent, height: box.height, hit: hits.every((hit) => hit === element) };
    }),
  );
  expect(found.length).toBeGreaterThan(0);
  for (const pill of found) expect(pill.hit, pill.name).toBe(true);
  expect(Math.max(...found.map((pill) => pill.height))).toBeLessThan(36);
}

/**
 * A single choice is one track with a pill under the chosen option (#1314). The pill slides, so the check waits
 * until it covers the option.
 */
async function expectPillOn(group: Locator, name: string): Promise<void> {
  await expect(group).toHaveClass(/\bsegmented\b/);
  const option = group.getByRole("button", { name, exact: true });
  await expect(option).toHaveAttribute("aria-pressed", "true");
  await expect(group.locator("button[aria-pressed='true']")).toHaveCount(1);
  const pill = group.locator(".segmented-pill");
  await expect
    .poll(async () => {
      const [a, b] = await Promise.all([pill.boundingBox(), option.boundingBox()]);
      if (a === null || b === null) return Number.POSITIVE_INFINITY;
      return Math.max(
        Math.abs(a.x - b.x),
        Math.abs(a.y - b.y),
        Math.abs(a.width - b.width),
        Math.abs(a.height - b.height),
      );
    })
    .toBeLessThan(1);
}

/** Opens Settings, then a section by its card on the home page, which a phone shows too. */
async function openSettings(page: Page, section?: string): Promise<void> {
  // Only the main navigation: a chat or a project in the list may also have "Settings" in its name.
  const nav = page.getByRole("navigation", { name: "Main" });
  if (test.info().project.name === "desktop") await nav.getByRole("button", { name: /^Settings/ }).click();
  else {
    // On a phone, the visor takes the place of Settings. It opens the home page, which has a gear (#761).
    await nav.locator(".main-nav-visor").click();
    await page
      .locator(".home-buttons")
      .getByRole("button", { name: /^Settings/ })
      .click();
  }
  const heading = page.getByRole("heading", { level: 1 });
  if (section === undefined) {
    await expect(heading).toHaveText("Settings");
    return;
  }
  const opener =
    section === "Setup"
      ? page.getByRole("button", { name: "See every step" })
      : page.locator(".section-card", { hasText: section });
  // Under load, a tap just after Settings opens can be lost while the page still draws, so it taps again.
  await expect(async () => {
    if ((await heading.textContent()) !== section) await opener.click({ timeout: 2_000 });
    await expect(heading).toHaveText(section, { timeout: 2_000 });
  }).toPass();
}

/** The browser resolves a token to the same form as a computed style, so the two compare as text. */
async function tokenColour(page: Page, name: string): Promise<string> {
  return page.evaluate((each) => {
    const probe = document.createElement("i");
    probe.style.color = `var(${each})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, name);
}

async function style(
  locator: Locator,
  property: "backgroundColor" | "backgroundImage" | "borderTopColor" | "borderTopWidth" | "borderLeftWidth",
): Promise<string> {
  return locator.evaluate((element, each) => getComputedStyle(element)[each], property);
}

/** The task chip under the answer opens the tasks of that answer, also on a phone. They ended with the turn. */
async function expectBackgroundTasks(page: Page): Promise<void> {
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

test("a Tailscale account that this Eva does not let in sees why, instead of a page that waits (#322)", async ({
  page,
}) => {
  const reason = "This Eva does not let in the Tailscale account partner@example.com. Run `eva setup`.";
  await page.route("**/api/**", (route) =>
    route.fulfill({ status: 403, json: { error: reason, code: "tailscale_account_refused" } }),
  );
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "This account cannot open this Eva" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText(reason);
});

test("a wrong token is refused, and the page asks again", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel(/Token/).fill("wrong");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("alert")).toHaveText("This token is not valid.");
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

/** Waits until the element is the given height, give or take the rounding of a pixel. */
async function expectHeight(element: Locator, expected: number): Promise<void> {
  await expect
    .poll(async () => Math.abs(((await element.boundingBox())?.height ?? 0) - expected))
    .toBeLessThanOrEqual(1);
}

/** Drags the handle up by the offset, in steps, as a hand does. A negative offset drags it down. */
async function dragHandleUp(page: Page, handle: Locator, offset: number): Promise<void> {
  const box = await handle.boundingBox();
  if (box === null) throw new Error("The handle has no box.");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - offset, { steps: 5 });
  await page.mouse.up();
}

test("a drag of the handle sets the tallest height of the message box (issue 660)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  const handle = page.getByRole("separator", { name: "Height of the text" });
  // A short message has nothing to resize.
  await box.fill("Hello Eva");
  await expect(handle).toHaveCount(0);

  const long = Array.from({ length: 40 }, (_, line) => `Line ${String(line + 1)}`).join("\n");
  await box.fill(long);
  await expect(handle).toBeVisible();
  const usual = (await box.boundingBox())?.height ?? 0;

  await dragHandleUp(page, handle, 100);
  await expectHeight(box, usual + 100);
  await dragHandleUp(page, handle, -200);
  await expectHeight(box, usual - 100);

  // Each browser keeps the height after a reload.
  await page.reload();
  await page.getByRole("textbox", { name: "Message" }).fill(long);
  await expectHeight(box, usual - 100);

  // A double click gives the usual height back.
  await handle.dblclick();
  await expectHeight(box, usual);

  // A box whose text does not scroll yet keeps its limit: ArrowUp raises the limit, not the height of the text.
  await box.fill(long.split("\n").slice(0, 6).join("\n"));
  await expect(handle).toBeVisible();
  await handle.focus();
  await page.keyboard.press("ArrowUp");
  await box.fill(long);
  await expectHeight(box, usual + 16);
});

test("a short window folds the message box to one row, and + opens every setting of the row (#943)", async ({
  page,
}) => {
  await logIn(page);
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: viewport?.width ?? 1280, height: 440 });
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  await expect(page.locator(".composer-box.folded")).toHaveCount(1);
  // The row of chips folds away: the engine chip is in the + menu now.
  await expect(page.locator(".composer-row")).toHaveCount(0);
  await box.fill("Words for a short window");
  await box.focus();
  // The menu reads the engines when it opens. The check of the Engine choice below waits for that read.
  const engines = page.waitForResponse("**/api/settings/setup");
  await page.getByRole("button", { name: "Attach and settings" }).click();
  const menu = page.getByRole("dialog", { name: "Attach and settings" });
  // Each source opens its own picker, so a phone opens the camera or the gallery directly (#1164).
  for (const [name, accept, capture] of [
    ["Camera", "image/*", "environment"],
    ["Photos", "image/*,video/*", null],
    ["Files", null, null],
  ] as const) {
    const chooser = page.waitForEvent("filechooser");
    await menu.getByRole("button", { name }).click();
    const input = (await chooser).element();
    expect(await input.getAttribute("accept")).toBe(accept);
    expect(await input.getAttribute("capture")).toBe(capture);
    await page.getByRole("button", { name: "Attach and settings" }).click();
  }
  // A line separates each part of the menu: the sources, the text actions, the saved prompts and the engine.
  await expect(menu.locator(".menu-divider")).not.toHaveCount(0);
  await expect(menu.getByRole("button", { name: "Polish" })).toBeVisible();
  // Each item has its own icon, in the column of the sources' icons, and the model is one compact control (#1314).
  await expect(menu.locator(".composer-actions button:not(:has(.icon))")).toHaveCount(0);
  await expectPillOn(menu.getByRole("group", { name: "Model" }), "Smart");
  // The demo finds one engine, and one engine is no choice.
  await engines;
  await expect(menu.getByRole("group", { name: "Engine" })).toHaveCount(0);
  await expect(menu.getByRole("slider", { name: "Effort" })).toBeVisible();
  // The tap keeps the focus in the text, so a phone keyboard stays open.
  await expect(box).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  // A saved prompt from the + menu goes at the cursor, not at the end.
  await box.press("Home");
  for (const _letter of "Words") await box.press("ArrowRight");
  await page.getByRole("button", { name: "Attach and settings" }).click();
  await menu.getByRole("button", { name: "Summary" }).click();
  await expect(menu).toHaveCount(0);
  await expect(box).toHaveValue(/^Words.+ for a short window$/s);

  // A tall window keeps the row of chips, as before.
  await page.setViewportSize({ width: viewport?.width ?? 1280, height: viewport?.height ?? 720 });
  await expect(page.locator(".composer-box.folded")).toHaveCount(0);
  await expect(page.locator(".composer-row .chip-picker > .chip")).toBeVisible();
});

test("a text too long for the box opens a large editor, and Send from it sends (#943)", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  const editor = page.getByRole("button", { name: "Open the large editor" });
  await box.fill("A short line");
  await expect(editor).toHaveCount(0);
  const long = Array.from({ length: 30 }, (_, line) => `Row ${String(line + 1)} of a long note`).join("\n");
  await box.fill(long);
  const usual = (await box.boundingBox())?.height ?? 0;
  await editor.click();
  await expect(page.getByRole("button", { name: "Close the large editor" })).toBeVisible();
  await expect.poll(async () => (await box.boundingBox())?.height ?? 0).toBeGreaterThan(usual + 50);
  await expect(box).toBeFocused();
  // Escape gives the box back.
  await page.keyboard.press("Escape");
  await expect(editor).toBeVisible();
  await editor.click();
  await box.press("Control+Enter");
  await expect(page.locator(".message.user").first()).toContainText("Row 30 of a long note");
  await expect(page.getByRole("button", { name: "Close the large editor" })).toHaveCount(0);
});

test("Enter and Shift+Enter start a new line, and only Ctrl+Enter sends (#1040)", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("First line");
  await box.press("Enter");
  await box.press("Shift+Enter");
  await box.pressSequentially("Third line");
  await expect(box).toHaveValue("First line\n\nThird line");
  await expect(page.locator(".message.user")).toHaveCount(0);
  await box.press("Control+Enter");
  await expect(page.locator(".message.user").first()).toContainText("Third line");
  await expect(box).toHaveValue("");
});

test("Settings makes Enter send, and Shift+Enter then starts a new line (#1061)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/settings/personalize/send-key");
  const card = page.getByRole("region", { name: "Send key", exact: true });
  const choices = card.getByRole("group", { name: "Send with" });
  await expect(choices.getByRole("button", { name: "Ctrl+Enter" })).toHaveAttribute("aria-pressed", "true");
  await choices.getByRole("button", { name: "Enter", exact: true }).click();
  await expect(choices.getByRole("button", { name: "Enter", exact: true })).toHaveAttribute("aria-pressed", "true");
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("First line");
  await box.press("Shift+Enter");
  await box.pressSequentially("Second line");
  await expect(box).toHaveValue("First line\nSecond line");
  await expect(page.locator(".message.user")).toHaveCount(0);
  await box.press("Enter");
  await expect(page.locator(".message.user").first()).toContainText("Second line");
  await expect(box).toHaveValue("");
});

test("Settings turns every send key off, and then only the send button sends (#1097)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/settings/personalize/send-key");
  const choices = page.getByRole("region", { name: "Send key", exact: true }).getByRole("group", { name: "Send with" });
  const shiftEnter = choices.getByRole("button", { name: "Shift+Enter" });
  await shiftEnter.click();
  await expect(shiftEnter).toHaveAttribute("aria-pressed", "true");
  await expect(choices.getByRole("button", { name: "Ctrl+Enter" })).toHaveAttribute("aria-pressed", "true");
  await shiftEnter.click();
  await choices.getByRole("button", { name: "Ctrl+Enter" }).click();
  for (const chip of await choices.getByRole("button").all())
    await expect(chip).toHaveAttribute("aria-pressed", "false");
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("Only the button");
  await box.press("Control+Enter");
  await box.press("Enter");
  await expect(page.locator(".message.user")).toHaveCount(0);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator(".message.user").first()).toContainText("Only the button");
});

test("a send turns the box into the new bubble, and reduced motion plays no morph (#943)", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  // The copy lives for half a second. A watcher on the page sees it even when a slow machine skips the polls.
  const watchMorphs = (): Promise<void> =>
    page.evaluate(() => {
      const seen = { count: 0 };
      Object.assign(window, { morphsSeen: seen });
      new MutationObserver((changes) => {
        for (const change of changes)
          for (const added of change.addedNodes)
            if (added instanceof HTMLElement && added.classList.contains("send-morph")) seen.count += 1;
      }).observe(document.body, { childList: true });
    });
  const morphsSeen = (): Promise<number> =>
    page.evaluate(() => (window as unknown as { morphsSeen: { count: number } }).morphsSeen.count);
  const box = page.getByRole("textbox", { name: "Message" });
  await watchMorphs();
  await box.fill("A morph to watch");
  await box.press("Control+Enter");
  await expect.poll(morphsSeen).toBe(1);
  // The copy leaves the bubble whole when it lands.
  await expect(page.locator(".send-morph")).toHaveCount(0);
  const bubble = page.locator(".message.user").first();
  await expect(bubble).toContainText("A morph to watch");
  await expect(bubble).toHaveCSS("opacity", "1");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await watchMorphs();
  await box.fill("A calm second message");
  await box.press("Control+Enter");
  await expect(page.locator(".message.user").last()).toContainText("A calm second message");
  // Past the time of a whole morph, none has come.
  await page.waitForTimeout(800);
  expect(await morphsSeen()).toBe(0);
});

test("the first message of a new chat slides its panel in, and its stored turn does not fade in again (#1053)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  // The classes of the panel when it comes, and of each bubble the stored turn draws. A watcher sees each one, even
  // when a slow machine skips the polls.
  await page.evaluate(() => {
    const seen = { panel: [] as string[], bubbles: [] as string[], answers: [] as string[] };
    Object.assign(window, { sendSeen: seen });
    new MutationObserver((changes) => {
      for (const change of changes)
        for (const added of change.addedNodes) {
          if (!(added instanceof HTMLElement)) continue;
          const panel = added.matches(".chat-panel-frame") ? added : added.querySelector(".chat-panel-frame");
          if (panel !== null) seen.panel.push(panel.className);
          // Only a stored turn gives its bubble a turn key. Each answer counts: the running one comes first.
          for (const [list, stored] of [
            [seen.bubbles, ".msg.me[data-turn] .message.user"],
            [seen.answers, ".message.answer"],
          ] as const)
            for (const message of [added, ...added.querySelectorAll(stored)])
              if (message.matches(stored)) list.push(message.className);
        }
    }).observe(document.body, { childList: true, subtree: true });
  });
  interface Seen {
    panel: string[];
    bubbles: string[];
    answers: string[];
  }
  const seen = (): Promise<Seen> => page.evaluate(() => (window as unknown as { sendSeen: Seen }).sendSeen);
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("A first message");
  await box.press("Control+Enter");
  await expect(page.locator(".message.user").first()).toContainText("A first message");
  // A phone has no panel column: its header opens the details in a sheet.
  if (test.info().project.name !== "phone") {
    await expect.poll(async () => (await seen()).panel.length).toBeGreaterThan(0);
    expect((await seen()).panel[0]).toContain("opening");
    await expect(page.locator(".chat-panel-frame")).toHaveClass(/\bopen\b/);
  }
  await expect.poll(async () => (await seen()).bubbles.length).toBeGreaterThan(0);
  for (const name of (await seen()).bubbles) expect(name).toContain("settled");
  // The running answer showed first, so its stored copy takes its place with no fade.
  await expect(page.locator(".message.answer").first()).toContainText("Echo");
  await expect(page.locator(".message.answer .answer-actions").first()).toBeVisible();
  const answers = (await seen()).answers;
  expect(answers.length).toBeGreaterThan(1);
  expect(answers.at(-1)).toContain("settled");
});

test("an answer bubble grows to each new size, and an opened chat or reduced motion plays no morph (#1331)", async ({
  page,
}) => {
  // A watcher sees each size morph of an answer bubble, even when a slow machine skips the polls.
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { morphsSeen: seen });
    const animate = Object.getOwnPropertyDescriptor(Element.prototype, "animate")?.value as Element["animate"];
    Element.prototype.animate = function (this: Element, frames, options) {
      if (this.matches(".message.answer") && Array.isArray(frames) && "height" in (frames[0] ?? {}))
        seen.push(this.className);
      return animate.call(this, frames, options);
    };
  });
  const seen = (): Promise<string[]> => page.evaluate(() => (window as unknown as { morphsSeen: string[] }).morphsSeen);
  await logIn(page);
  await newChat(page);
  const composer = page.getByLabel("Message").first();
  const ended = page.locator(".msg", { hasText: "More words to end it." });
  await composer.fill("stream it");
  await composer.press("Control+Enter");
  // The running answer grows when its first words come.
  await expect(page.locator(".msg:has(.working)")).toContainText("Streaming the words of this answer");
  await expect.poll(async () => (await seen()).some((name) => name.includes("live"))).toBe(true);
  await page
    .getByRole("region", { name: "Eva asks for permission" })
    .getByRole("button", { name: "Allow once" })
    .click();
  // The stored answer grows from the size of the running one, as its actions come in.
  await expect(ended.locator(".answer-actions")).toHaveCount(1);
  await expect.poll(async () => (await seen()).some((name) => name.includes("settled"))).toBe(true);
  // A chat that opens shows its bubbles at once.
  await page.reload();
  await expect(ended.locator(".answer-actions")).toHaveCount(1);
  expect(await seen()).toEqual([]);
  // With reduced motion, a new answer changes its size at once.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await composer.fill("stream it");
  await composer.press("Control+Enter");
  await expect(page.locator(".msg:has(.working)")).toContainText("Streaming the words of this answer");
  await page
    .getByRole("region", { name: "Eva asks for permission" })
    .getByRole("button", { name: "Allow once" })
    .click();
  await expect(ended.locator(".answer-actions")).toHaveCount(2);
  expect(await seen()).toEqual([]);
});

test("a send glides the chat down to the new bubble, and the bubble lands above the box", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await logIn(page);
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  const tall = Array.from({ length: 12 }, (_, line) => `Glide row ${String(line + 1)}`).join("\n");
  // Two tall messages make the chat taller than the screen, so a send must scroll.
  for (const text of [tall, tall]) {
    await box.fill(text);
    await box.press("Control+Enter");
    await expect(page.locator(".message.user").last()).toContainText("Glide row 12");
    await page.waitForTimeout(800);
  }
  await page.evaluate(() => {
    const scroller = document.querySelector(".branches");
    if (scroller === null) throw new Error("no chat");
    const tops: number[] = [];
    Object.assign(window, { glideTops: tops });
    const sample = (): void => {
      tops.push(scroller.scrollTop);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await box.fill(tall);
  await box.press("Control+Enter");
  await page.waitForTimeout(900);
  const tops = await page.evaluate(() => (window as unknown as { glideTops: number[] }).glideTops);
  // The chat moves over many frames, and never back up.
  expect(new Set(tops).size).toBeGreaterThan(4);
  for (let index = 1; index < tops.length; index += 1)
    expect(tops[index] ?? 0).toBeGreaterThanOrEqual((tops[index - 1] ?? 0) - 1);
  const bubble = await page.locator(".message.user").last().boundingBox();
  const composer = await page.locator(".composer-box").boundingBox();
  expect((bubble?.y ?? 0) + (bubble?.height ?? 0)).toBeLessThanOrEqual((composer?.y ?? 0) + 1);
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

/** Opens the "More actions" menu of the chat header and picks an item. */
async function chooseFromMore(page: Page, item: string): Promise<void> {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menu", { name: "Chat actions" }).getByRole("menuitem", { name: item, exact: true }).click();
}

/** Drags a bottom sheet from its grab handle, slowly, so the release is no flick. */
async function dragSheet(page: Page, sheet: Locator, distance: number): Promise<void> {
  // The box of a sheet that still slides in is lower than its place.
  await expect(sheet).toHaveCSS("transform", "none");
  const box = await sheet.boundingBox();
  if (box === null) throw new Error("The sheet has no box.");
  const x = box.x + box.width / 2;
  const y = box.y + 12;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + distance, { steps: 20 });
  // A pause before the release, so the drag has no speed.
  await page.waitForTimeout(150);
  await page.mouse.up();
}

test("a drag down on the grab handle closes a sheet, as the Back button does (#1055)", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "A computer shows a box, not a sheet.");
  await logIn(page);
  await newChat(page);
  const rename = page.getByRole("dialog", { name: "Rename chat" });
  await chooseFromMore(page, "Rename");
  await expect(rename).toBeVisible();

  // A short drag springs the sheet back.
  await dragSheet(page, rename, 30);
  await expect(rename).toBeVisible();
  await expect(rename).toHaveCSS("transform", "none");

  // A changed title asks first, as with the Back button.
  await page.getByLabel("Chat title").fill("Draft");
  await dragSheet(page, rename, 300);
  const question = page.getByRole("dialog", { name: "Unsaved changes" });
  await expect(question).toBeVisible();
  // The question opens from Back itself, so a drag does not close it.
  await dragSheet(page, question, 300);
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Discard and close" }).click();
  await expect(rename).toHaveCount(0);

  await chooseFromMore(page, "Rename");
  await dragSheet(page, rename, 300);
  await expect(rename).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New chat");
});

test("a finger drags a sheet down to close it (#1055)", async ({ browser, baseURL }) => {
  test.skip(test.info().project.name !== "phone", "A computer shows a box, not a sheet.");
  const context = await browser.newContext({
    baseURL: baseURL ?? "",
    viewport: { width: 375, height: 812 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await logIn(page);
  await newChat(page);
  const rename = page.getByRole("dialog", { name: "Rename chat" });
  await chooseFromMore(page, "Rename");
  await expect(rename).toHaveCSS("transform", "none");
  const box = await rename.boundingBox();
  if (box === null) throw new Error("The sheet has no box.");
  // A real touch, so the browser decides about the scroll as on a phone.
  const touch = await context.newCDPSession(page);
  const x = box.x + box.width / 2;
  const at = (y: number): { x: number; y: number }[] => [{ x, y }];
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(box.y + 12) });
  for (let step = 1; step <= 20; step += 1) {
    await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(box.y + 12 + step * 15) });
  }
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(rename).toHaveCount(0);
  await context.close();
});

test("a closed menu and a closed dialog fade out as copies that take no input, and reduced motion leaves none (#1317)", async ({
  page,
}) => {
  // A browser that a test drives gets no copy, so that no other test finds a fading copy. This one asks for them.
  await page.addInitScript(() => localStorage.setItem("eva-exit-fade-in-tests", "on"));
  await logIn(page);
  await newChat(page);
  // A copy lives for about a tenth of a second. A watcher on the page sees each one, even when a slow machine skips the polls.
  const watchGhosts = (): Promise<void> =>
    page.evaluate(() => {
      const seen: { classes: string; hidden: string | null; inert: boolean; pointer: string }[] = [];
      Object.assign(window, { ghostsSeen: seen });
      new MutationObserver((changes) => {
        for (const change of changes)
          for (const added of change.addedNodes)
            if (added instanceof HTMLElement && added.classList.contains("exit-ghost"))
              seen.push({
                classes: added.className,
                hidden: added.getAttribute("aria-hidden"),
                inert: added.inert,
                pointer: getComputedStyle(added).pointerEvents,
              });
      }).observe(document.body, { childList: true, subtree: true });
    });
  const ghostsSeen = (): Promise<{ classes: string; hidden: string | null; inert: boolean; pointer: string }[]> =>
    page.evaluate(() => (window as unknown as { ghostsSeen: [] }).ghostsSeen);
  const more = page.getByRole("button", { name: "More actions" });
  const menu = page.getByRole("menu", { name: "Chat actions" });

  await watchGhosts();
  await more.click();
  await page.keyboard.press("Escape");
  // The real menu leaves at once. Only its copy fades.
  await expect(menu).toHaveCount(0);
  await expect.poll(async () => (await ghostsSeen()).length).toBe(1);
  const [menuGhost] = await ghostsSeen();
  expect(menuGhost?.classes).toContain("menu");
  expect(menuGhost?.hidden).toBe("true");
  expect(menuGhost?.inert).toBe(true);
  // A tap right after a close goes through the copy to the page below.
  expect(menuGhost?.pointer).toBe("none");
  await expect(page.locator(".exit-ghost")).toHaveCount(0);

  await chooseFromMore(page, "Rename");
  await page.getByLabel("Chat title").press("Escape");
  await expect
    .poll(async () => (await ghostsSeen()).some((ghost) => ghost.classes.includes("dialog-backdrop")))
    .toBe(true);
  await expect(page.locator(".exit-ghost")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await watchGhosts();
  await more.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await ghostsSeen()).toEqual([]);
});

test("a new page fades in, and reduced motion shows it at once (#1317)", async ({ page }) => {
  await logIn(page);
  await openSchedules(page);
  // The page can replace its element, such as its loading shape, so each read finds the element again.
  const schedules = page.locator(".app-body > :last-child");
  await expect.poll(() => schedules.evaluate((element) => getComputedStyle(element).animationName)).toBe("page-in");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openSettings(page);
  const settings = page.locator(".app-body > :last-child");
  await expect.poll(() => settings.evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
});

test("the More actions menu works from the keyboard, and the focus never gets lost", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const more = page.getByRole("button", { name: "More actions" });
  const menu = page.getByRole("menu", { name: "Chat actions" });
  await more.click();
  await expect(menu.getByRole("menuitem", { name: "Rename", exact: true })).toBeFocused();
  await page.keyboard.press("End");
  await expect(menu.getByRole("menuitem", { name: "Delete chat" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Rename", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();

  await more.click();
  await page.keyboard.press("Tab");
  await expect(menu).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);

  await chooseFromMore(page, "Rename");
  await page.getByLabel("Chat title").press("Escape");
  await expect(more).toBeFocused();

  await chooseFromMore(page, "Delete chat");
  const keep = page.getByRole("dialog", { name: "Delete “New chat”?" }).getByRole("button", { name: "Keep" });
  await expect(keep).toBeFocused();
  await keep.click();
  await expect(more).toBeFocused();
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

test("a right click on a project opens its pages from the menu", async ({ page }) => {
  await logIn(page);
  await openProjects(page);
  const card = projectCard(page, /Example app/);
  const menu = page.getByRole("menu", { name: /^Actions of / });
  // On a phone, earlier tests' projects push the card down, so the project list scrolls. Likely, a
  // refresh of the list while their chats end scrolls it again, and a scroll closes the menu (#768).
  await waitUntilNoChatWorks(page);
  await expect(async () => {
    await card.click({ button: "right" });
    await menu.getByRole("menuitem", { name: "Details" }).click({ timeout: 2_000 });
  }).toPass({ timeout: 10_000 });
  await expect(page.getByRole("heading", { name: /· Details$/ })).toBeVisible();
  await expect(menu).toHaveCount(0);
});

/** Waits until the chat's turn and its vault sync are over, so a delete is not refused. */
async function waitUntilIdle(page: Page, chatId: string): Promise<void> {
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
async function waitUntilNewestChatSeen(page: Page): Promise<void> {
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
async function waitUntilNoChatWorks(page: Page): Promise<void> {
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
async function chatIdNamed(page: Page, title: string): Promise<string> {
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
async function newAnsweredChat(page: Page, text: string): Promise<string> {
  const title = `${text} (${test.info().project.name})`;
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill(title);
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText(title);
  return title;
}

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

test("each entry of the main navigation opens the page that the person last saw in it (#1206)", async ({ page }) => {
  await logIn(page);
  const first = await newAnsweredChat(page, "Chat to come back to");
  await newAnsweredChat(page, "Newer chat");
  await openList(page);
  await page.locator(".sidebar .list-item", { hasText: first }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(first);
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("button", { name: /^Files/ }).click();
  await expect(page).toHaveURL(/#\/files$/);
  await page.evaluate(() => (window.location.hash = "#/files/Notes"));

  // Chats opens the chat that the person read, not the newest one.
  await nav.getByRole("button", { name: /^Chats/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(first);
  await expect(page).toHaveURL(new RegExp(`#/chats/${await chatIdNamed(page, first)}$`));

  // Files opens the folder that the person read. A tap on the open entry goes to its top.
  await nav.getByRole("button", { name: /^Files/ }).click();
  await expect(page).toHaveURL(/#\/files\/Notes$/);
  await nav.getByRole("button", { name: /^Files/ }).click();
  await expect(page).toHaveURL(/#\/files$/);
});

test("a half-written message shows on another device, live and after a reload (issue 652)", async ({
  page,
  browser,
}) => {
  await logIn(page);
  const title = await newAnsweredChat(page, "Unsent text across devices");
  const address = `/#/chat/${await chatIdNamed(page, title)}`;
  // A second browser stands in for the phone.
  const phoneContext = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const phone = await phoneContext.newPage();
  await logIn(phone);
  await phone.goto(address);
  await expect(phone.getByRole("heading", { level: 1 })).toHaveText(title);
  await page.getByLabel("Message").first().fill("Started on the computer");
  await expect(phone.getByLabel("Message").first()).toHaveValue("Started on the computer");
  await phone.getByLabel("Message").first().fill("Finished on the phone");
  await page.reload();
  await expect(page.getByLabel("Message").first()).toHaveValue("Finished on the phone");
  // A clear, such as at a send, reaches every device.
  await phone.getByLabel("Message").first().fill("");
  await expect(page.getByLabel("Message").first()).toHaveValue("");
  await phoneContext.close();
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

test("an answer keeps its line breaks, lists and paragraphs (#37)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("show me a list");
  await composer.press("Control+Enter");
  const answer = page.locator(".message.answer").first();
  await expect(answer.locator("li")).toHaveText(["first", "second"]);
  await expect(answer.locator("p")).toHaveText(["Two steps:", "Done."]);
});

test("a file that an answer sends shows as a download button, not as a marker (#581)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("hand me the parcel");
  await composer.press("Control+Enter");
  const answer = page.locator(".message.answer").first();
  await expect(answer.locator(".answer-body")).toHaveText("Here are the trips.");
  const button = answer.getByRole("button", { name: "Download 2027-trips.md" });
  await expect(button).toBeVisible();
  const download = page.waitForEvent("download");
  await button.click();
  expect((await download).suggestedFilename()).toBe("2027-trips.md");
});

test("an image that an answer sends shows small, and a tap shows it whole (#1302)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("frame the vista");
  await composer.press("Control+Enter");
  const answer = page.locator(".message.answer").first();
  const thumb = answer.getByRole("button", { name: "Show landscape.png" });
  await expect(thumb).toBeVisible();
  await expect(answer.getByRole("button", { name: "Download landscape.png" })).toHaveCount(0);
  await expect
    .poll(() => thumb.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  // The bubble loads a small copy, and only the tap loads the whole file (#1345).
  await expect(thumb.locator("img")).toHaveAttribute("src", /^\/api\/files\/thumbnail\?/);
  await thumb.click();
  const whole = page.getByRole("dialog", { name: "landscape.png" });
  await expect(whole.getByRole("img", { name: "landscape.png" })).toBeVisible();
  await expect(whole.getByRole("img", { name: "landscape.png" })).toHaveAttribute("src", /^\/api\/files\/download\?/);
  const download = page.waitForEvent("download");
  await whole.getByRole("button", { name: "Download landscape.png" }).click();
  expect((await download).suggestedFilename()).toBe("landscape.png");
  await page.keyboard.press("Escape");
  await expect(whole).toHaveCount(0);
});

test("the arrow keys and two buttons move between the images of a message (#1356)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("frame both vistas");
  await composer.press("Control+Enter");
  await page.locator(".message.answer").first().getByRole("button", { name: "Show landscape.png" }).click();
  const viewer = page.getByRole("dialog");
  await expect(viewer).toHaveAccessibleName("landscape.png");
  await expect(viewer.getByRole("button", { name: "Previous image" })).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("ArrowRight");
  await expect(viewer).toHaveAccessibleName("dusk.png");
  await expect(viewer.getByRole("img", { name: "dusk.png" })).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Next image" })).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(viewer).toHaveAccessibleName("landscape.png");
  await viewer.getByRole("button", { name: "Next image" }).click();
  await expect(viewer).toHaveAccessibleName("dusk.png");
  await viewer.getByRole("button", { name: "Previous image" }).click();
  await expect(viewer).toHaveAccessibleName("landscape.png");
  // One Back closes the viewer: a step between images adds no Back layer.
  await page.goBack();
  await expect(viewer).toHaveCount(0);
});

test("a message with one image shows no buttons to other images (#1356)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("frame the vista");
  await composer.press("Control+Enter");
  await page.locator(".message.answer").first().getByRole("button", { name: "Show landscape.png" }).click();
  const viewer = page.getByRole("dialog", { name: "landscape.png" });
  await expect(viewer.getByRole("img", { name: "landscape.png" })).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Next image" })).toHaveCount(0);
});

test("the full-screen image of a chat opens in Files (#1323)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("frame the vista");
  await composer.press("Control+Enter");
  await page.locator(".message.answer").first().getByRole("button", { name: "Show landscape.png" }).click();
  const whole = page.getByRole("dialog", { name: "landscape.png" });
  await whole.getByRole("button", { name: "Show landscape.png in Files" }).click();
  await expect(whole).toHaveCount(0);
  await expect(page).toHaveURL(/#\/files\/Media\/landscape\.png$/);
  await expect(
    page.getByRole("region", { name: "File preview" }).getByRole("img", { name: "landscape.png" }),
  ).toBeVisible();
});

test("an image that the person sends shows small in their bubble, and a tap shows it whole (#1302)", async ({
  page,
}) => {
  await logIn(page);
  await newChat(page);
  await page.locator(".composer input[type=file]:not([accept])").setInputFiles([
    {
      name: "view.png",
      mimeType: "image/png",
      buffer: readFileSync(new URL("demo-landscape.png", import.meta.url)),
    },
  ]);
  await expect(page.getByRole("list", { name: "Attached files" }).getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const message = page.locator(".message.user").last();
  const thumb = message.getByRole("button", { name: /^Show view-[0-9a-f]{12}\.png$/ });
  await expect(thumb).toBeVisible();
  await expect(message).not.toContainText("saved as");
  await expect
    .poll(() => thumb.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  await thumb.click();
  const whole = page.getByRole("dialog", { name: /^view-[0-9a-f]{12}\.png$/ });
  await expect(whole.getByRole("img")).toBeVisible();
  // The stored turn gives the bubble a new element, and the image stays open.
  await expect(page.locator(".message.answer").last()).toContainText("view-");
  await expect(whole.getByRole("img")).toBeVisible();
  await whole.getByRole("button", { name: "Close full screen" }).click();
  await expect(whole).toHaveCount(0);
  await waitUntilNewestChatSeen(page);
});

test("an answer that suggests replies shows them as chips, and Tab puts the first in the box (#1166)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("make a weekend plan");
  await composer.press("Control+Enter");
  const answer = page.locator(".message.answer").first();
  await expect(answer).toContainText("Shall I add them to the calendar?");
  await expect(answer).not.toContainText("[[");
  const chips = page.getByRole("group", { name: "Suggested replies" });
  await expect(chips.getByRole("button")).toHaveText(["Yes, add themTab", "Only the first one", "Maybe later"]);
  // The box keeps its usual placeholder: the replies stand above it.
  await expect(composer).toHaveAttribute("placeholder", "Message Eva");
  await expect(composer).toHaveAccessibleDescription("Suggested reply: Yes, add them. Press Tab to put it in the box.");
  await expect(page.getByRole("button", { name: /voice note/ }).first()).toBeVisible();
  // On a computer, the first chip holds the key that puts it in the box.
  await expect(chips.getByRole("button", { name: "Yes, add them", exact: true }).locator("kbd")).toBeVisible();
  await expect(chips.getByRole("button", { name: "Maybe later" }).locator("kbd")).toHaveCount(0);
  const row = await chips.boundingBox();
  const box = await page.locator(".composer-box").first().boundingBox();
  expect((row?.y ?? 0) + (row?.height ?? 0)).toBeLessThanOrEqual(box?.y ?? 0);

  // A typed character hides the chips, and Tab then leaves the box as before.
  await composer.fill("x");
  await expect(chips).toBeHidden();
  // A space counts as a typed character too, so Tab keeps it and sends nothing.
  await composer.fill(" ");
  await expect(chips).toBeHidden();
  await composer.press("Tab");
  await expect(page.locator(".message.user")).toHaveCount(1);
  await expect(composer).toHaveValue(" ");
  await composer.fill("");
  await expect(chips).toBeVisible();

  await composer.focus();
  await composer.press("Tab");
  // The reply waits in the box, so the person can polish it. The cursor is at its end.
  await expect(composer).toHaveValue("Yes, add them");
  await expect(composer).toBeFocused();
  await expect(chips).toBeHidden();
  await expect(page.locator(".message.user")).toHaveCount(1);
  await composer.press("End");
  await page.keyboard.type(", please");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.user").last()).toHaveText("YouYes, add them, please");
  await expect(page.locator(".message.answer").last()).toContainText("Echo");
  // The newer answer suggests nothing, so the old replies are gone.
  await expect(chips).toBeHidden();
});

test("a click on a suggested reply puts it in the box (#1166)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("one more weekend plan");
  await composer.press("Control+Enter");
  await page.getByRole("group", { name: "Suggested replies" }).getByRole("button", { name: "Maybe later" }).click();
  await expect(composer).toHaveValue("Maybe later");
  await expect(composer).toBeFocused();
  await expect(page.locator(".message.user")).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Suggested replies" })).toBeHidden();
});

test("the menu of a suggested reply sends it at once, or puts it in the box (#1360)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("a calm weekend plan");
  await composer.press("Control+Enter");
  const chips = page.getByRole("group", { name: "Suggested replies" });
  await rightClickInView(chips.getByRole("button", { name: "Maybe later" }));
  const menu = page.getByRole("menu", { name: "Actions for the suggested reply" });
  await expect(menu.getByRole("menuitem")).toHaveText(["Send", "Put in the box"]);
  await menu.getByRole("menuitem", { name: "Put in the box" }).click();
  await expect(composer).toHaveValue("Maybe later");
  await expect(page.locator(".message.user")).toHaveCount(1);

  await composer.fill("");
  await rightClickInView(chips.getByRole("button", { name: "Only the first one" }));
  await menu.getByRole("menuitem", { name: "Send" }).click();
  await expect(page.locator(".message.user").last()).toHaveText("YouOnly the first one");
  await expect(composer).toHaveValue("");
});

test("kept suggested replies stay while the person types, and a tap replaces the text (#1191)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/settings/personalize/suggested-replies");
  const choices = page
    .getByRole("region", { name: "Suggested replies", exact: true })
    .getByRole("group", { name: "While you type" });
  await expect(choices.getByRole("button", { name: "Hide when you type" })).toHaveAttribute("aria-pressed", "true");
  await choices.getByRole("button", { name: "Keep while you type" }).click();
  await expect(page.getByText("A tap on a reply replaces your text.", { exact: false })).toBeVisible();
  await newChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("a kept weekend plan");
  await composer.press("Control+Enter");
  const chips = page.getByRole("group", { name: "Suggested replies" });
  await expect(chips.getByRole("button")).toHaveCount(3);
  await composer.fill("Not sure");
  await expect(chips).toBeVisible();
  // Tab only takes a reply in the empty box, so it never drops the typed text.
  await expect(chips.locator("kbd")).toHaveCount(0);
  await composer.press("Tab");
  await expect(composer).not.toBeFocused();
  await expect(composer).toHaveValue("Not sure");
  await chips.getByRole("button", { name: "Maybe later" }).click();
  await expect(composer).toHaveValue("Maybe later");
  // A second tap keeps the typed text for Undo.
  await chips.getByRole("button", { name: "Only the first one" }).click();
  await expect(composer).toHaveValue("Only the first one");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(composer).toHaveValue("Not sure");
  // A reply sent from its menu leaves the typed draft in the box (#1360).
  await rightClickInView(chips.getByRole("button", { name: "Maybe later" }));
  await page
    .getByRole("menu", { name: "Actions for the suggested reply" })
    .getByRole("menuitem", { name: "Send" })
    .click();
  await expect(page.locator(".message.user").last()).toHaveText("YouMaybe later");
  await expect(composer).toHaveValue("Not sure");
});

test("a long suggested reply shows whole in its chip, never cut (#1127)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("my garden question");
  await composer.press("Control+Enter");
  const longest = "Water the roses, the tomatoes and the basil before lunch, ok";
  const chip = page.getByRole("group", { name: "Suggested replies" }).getByRole("button", { name: longest });
  await expect(chip).toBeVisible();
  const cut = (element: Element): boolean =>
    element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1;
  expect(await chip.locator("span").first().evaluate(cut)).toBe(false);
});

test("the row of suggested replies fades only an edge with more chips past it (#1172)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("my garden question");
  await composer.press("Control+Enter");
  const row = page.getByRole("group", { name: "Suggested replies" });
  await expect(row.getByRole("button").first()).toBeVisible();
  // A row as narrow as a phone, so the chips do not fit on every screen of the test.
  await row.evaluate((element) => {
    element.style.maxWidth = "240px";
  });
  // Headless Chromium draws no scroll bar, so test/unit/frontends/web/scrollbars.test.ts checks that the row hides it.
  const state = (): Promise<{ readonly start: number; readonly end: number }> =>
    row.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        start: parseFloat(style.getPropertyValue("--replies-fade-start")),
        end: parseFloat(style.getPropertyValue("--replies-fade-end")),
      };
    });
  await expect.poll(async () => (await state()).end).toBeGreaterThan(0);
  expect((await state()).start).toBe(0);
  await row.evaluate((element) => {
    element.scrollLeft = element.scrollWidth;
  });
  await expect.poll(async () => (await state()).start).toBeGreaterThan(0);
  expect((await state()).end).toBe(0);
});

test("the composer veils the chat behind its suggested replies, and the fade sits above it (#1234, #1349)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("my garden question");
  await composer.press("Control+Enter");
  await expect(page.getByRole("group", { name: "Suggested replies" }).getByRole("button").first()).toBeVisible();
  const looks = await page
    .locator(".composer")
    .first()
    .evaluate((element) => {
      const own = getComputedStyle(element);
      const fade = getComputedStyle(element, "::before");
      return {
        image: own.backgroundImage,
        colour: own.backgroundColor,
        band: own.borderImageSource,
        fadeImage: fade.borderImageSource,
        fadeBottom: parseFloat(fade.bottom),
        fadeTaps: fade.pointerEvents,
        height: element.getBoundingClientRect().height,
      };
    });
  // A border image paints the band past the box. A background of its own would show at the edges of the box again.
  expect(looks.image).toBe("none");
  expect(looks.colour).toMatch(/rgba\(.*, 0\)|transparent/);
  expect(looks.band).toContain("linear-gradient");
  expect(looks.fadeImage).toContain("linear-gradient");
  // The fade ends at the top edge of the composer, and a tap passes through it to the message.
  expect(looks.fadeBottom).toBeCloseTo(looks.height, 0);
  expect(looks.fadeTaps).toBe("none");
});

test("a suggested reply that the keyboard picks puts the focus back in the message box (#1166)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("a weekend plan by keyboard");
  await composer.press("Control+Enter");
  const chip = page
    .getByRole("group", { name: "Suggested replies" })
    .getByRole("button", { name: "Only the first one" });
  await chip.focus();
  await page.keyboard.press("Enter");
  await expect(composer).toHaveValue("Only the first one");
  await expect(composer).toBeFocused();
  await expect(page.locator(".message.user")).toHaveCount(1);
});

test("an answer links a vault path that exists, and leaves a missing one as code (#932)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("point at the journal");
  await composer.press("Control+Enter");
  const body = page.locator(".message.answer").first().locator(".answer-body");
  await expect(body.locator("code")).toHaveText(["2027-trips.md", "Paperwork/"]);
  await expect(body.locator("a.vault-link")).toHaveText(["2027-trips.md"]);
  await body.getByRole("link", { name: "2027-trips.md" }).click();
  await expect(page).toHaveURL(/#\/files\/Journal\/2027-trips\.md$/);
});

test("a vault link shows its path in the tooltip, and its menu opens it in a new tab or copies the path (#1205)", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("point at the journal");
  await composer.press("Control+Enter");
  const body = page.locator(".message.answer").first().locator(".answer-body");
  const link = body.getByRole("link", { name: "2027-trips.md" });
  await expect(link).not.toHaveAttribute("title");
  // A screen reader reads the path too, with no hover (#1205).
  await expect(link).toHaveAttribute("aria-description", "Journal/2027-trips.md");
  // The menu belongs to the links only: the rest of the answer stays selectable.
  expect(await body.evaluate((element) => getComputedStyle(element).userSelect)).not.toBe("none");
  if (test.info().project.name === "desktop") {
    await link.hover();
    await expect(page.getByRole("tooltip")).toHaveText("Journal/2027-trips.md");
  }

  const menu = page.getByRole("menu", { name: "Actions of “Journal/2027-trips.md”" });
  await link.click({ button: "right" });
  await expect(menu.getByRole("group", { name: "Journal/2027-trips.md" })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Copy the path" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Journal/2027-trips.md");

  // A long press on a phone opens the same menu, and its lift opens nothing.
  const box = await link.boundingBox();
  const at = { clientX: (box?.x ?? 0) + 5, clientY: (box?.y ?? 0) + 5, pointerType: "touch", bubbles: true };
  await link.dispatchEvent("pointerdown", at);
  await expect(menu.getByRole("group", { name: "Journal/2027-trips.md" })).toBeVisible();
  // The menu shows the path, so the long press shows no tooltip over it.
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await link.dispatchEvent("pointerup", at);
  await link.dispatchEvent("click", at);
  await expect(page).not.toHaveURL(/#\/files\//);

  const opened = context.waitForEvent("page");
  await menu.getByRole("menuitem", { name: "Open in a new tab" }).click();
  await expect(await opened).toHaveURL(/#\/files\/Journal\/2027-trips\.md$/);
  await expect(page).not.toHaveURL(/#\/files\//);

  await link.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Open", exact: true }).click();
  await expect(page).toHaveURL(/#\/files\/Journal\/2027-trips\.md$/);
});

test("a vault link of a live answer keeps the browser's menu, and gets Eva's menu when the turn ends (#1205)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("a live vault link");
  await composer.press("Control+Enter");
  // Each token of a live answer replaces its links, so a menu would close as soon as it opens.
  const live = page.locator(".msg:has(.working) a.vault-link");
  await expect(live).toHaveText("2027-trips.md");
  const opened = await live.evaluate((link) => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 });
    link.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(opened).toBe(false);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page
    .getByRole("region", { name: "Eva asks for permission" })
    .getByRole("button", { name: "Allow once" })
    .click();
  const stored = page.locator(".message.answer").first().getByRole("link", { name: "2027-trips.md" });
  await stored.click({ button: "right" });
  await expect(page.getByRole("menu", { name: "Actions of “Journal/2027-trips.md”" })).toBeVisible();
});

test("a vault link's menu closes when its link leaves the page, as when its path turns out missing (#1205)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("point at the journal");
  await composer.press("Control+Enter");
  const link = page.locator(".message.answer").first().getByRole("link", { name: "2027-trips.md" });
  await link.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Actions of “Journal/2027-trips.md”" });
  await expect(menu).toBeVisible();
  await link.evaluate((element) => element.remove());
  await expect(menu).toHaveCount(0);
});

test("a usage warning shows under the chat after its answer (issue #67)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("near the limit");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText("near the limit");
  await expect(page.getByRole("status").filter({ hasText: "usage limit" })).toContainText(
    /You used 86% of your 5-hour usage limit\. It resets (at|on) /,
  );
});

test("a notice stays on its turn after the turn ends and after a reload, apart from the answer (issue 157)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("what is on my calendar");
  await composer.press("Control+Enter");
  const answer = page.locator(".message.answer").first();
  await expect(answer).toContainText("No calendar today.");
  const note = page.locator(".turn-note").filter({ hasText: 'MCP server "google"' });
  await expect(note).toBeVisible();
  await page.reload();
  await expect(answer).toContainText("No calendar today.");
  await expect(note).toBeVisible();
  await expect(answer).not.toContainText("MCP server");
});

test("the answer shows its words while the engine writes them, then the whole text (issue 117)", async ({ page }) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("stream it");
  await composer.press("Control+Enter");
  const answer = page.locator(".msg:has(.working)");
  await expect(answer).toContainText("Streaming the words of this answer");
  await expect(answer).not.toContainText("to end it.");
  await page
    .getByRole("region", { name: "Eva asks for permission" })
    .getByRole("button", { name: "Allow once" })
    .click();
  await expect(page.locator(".msg", { hasText: "More words to end it." })).toBeVisible();
  await expect(answer).toHaveCount(0);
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
  await expect(page.getByRole("button", { name: "Send" })).toHaveCount(0);
  await expect(page.locator(".working")).toContainText(/Working · \d+ s/);
  // Eva queues a message sent during a turn, so typed text brings Send back.
  await composer.fill("one more");
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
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
  await expect(page.getByRole("button", { name: "Send" })).toHaveCount(0);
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

test("Copy copies the text of an answer", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn(page);
  const title = await newAnsweredChat(page, "Copy me");
  const answer = page.locator(".message.answer").first();
  await answer.getByRole("button", { name: "Copy" }).click();
  await expect(answer.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(title);
});

test("a right click on a message keeps the browser's menu, so a phone can select its text (#1200)", async ({
  page,
}) => {
  await logIn(page);
  const title = await newAnsweredChat(page, "Browser menu");
  const chatId = await chatIdNamed(page, title);
  await waitUntilIdle(page, chatId);

  // Eva drops no menu of her own on a message: the buttons under an answer give its actions.
  for (const message of [page.locator(".message.user").first(), page.locator(".message.answer").first()]) {
    const kept = await message.evaluate((element) => {
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 20 });
      element.dispatchEvent(event);
      return !event.defaultPrevented;
    });
    expect(kept).toBe(true);
  }
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("a code block of an answer gets its Copy button when the turn ends, and copies the exact code (#587)", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("a code block");
  await composer.press("Control+Enter");
  // A live answer changes with each token, so its block has no button yet.
  const live = page.locator(".msg:has(.working)");
  await expect(live.locator(".code-box pre")).toContainText("echo one");
  await expect(live.getByRole("button", { name: "Copy the code" })).toHaveCount(0);
  await page
    .getByRole("region", { name: "Eva asks for permission" })
    .getByRole("button", { name: "Allow once" })
    .click();
  const box = page.locator(".message.answer .code-box").first();
  const copy = box.getByRole("button", { name: "Copy the code" });
  await copy.click();
  await expect(box.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("echo one && echo <two>");
  // A selection by hand across the answer takes the code, not the button's word.
  const selected = await page
    .locator(".message.answer .answer-body")
    .first()
    .evaluate((body) => {
      getSelection()?.selectAllChildren(body);
      return getSelection()?.toString() ?? "";
    });
  expect(selected).toContain("echo one");
  expect(selected).not.toContain("Cop");
});

test("a quote of an answer gets a Copy button that copies its text with its line breaks (#1201)", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("send me a quote");
  await composer.press("Control+Enter");
  const answer = page.locator(".message.answer .answer-body").first();
  // The inner quote has no button of its own, so the buttons do not stack.
  const copy = answer.getByRole("button", { name: "Copy the quote" });
  await expect(copy).toHaveCount(1);
  await copy.click();
  await expect(answer.getByRole("button", { name: "Copied" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe("Hello team,\nthe demo is ready.\n\nfirst\nsecond\n\nan inner quote");
});

test("the composer's chip picks the engine before the first message, and the model between turns", async ({ page }) => {
  // The demo finds one engine, and one engine is no choice (#1314). A second one shows the Engine choice.
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const state = (await response.json()) as { engines: string[] };
    await route.fulfill({
      response,
      json: { ...state, engines: [...new Set([...state.engines, "claude-code", "pi"])] },
    });
  });
  await logIn(page);
  const chatId = await newChat(page);
  const chip = page.getByRole("button", { name: /Smart/ });
  await chip.click();
  const menu = page.getByRole("dialog", { name: "Engine, model and effort" });
  const picker = page.locator(".chip-picker > .chip");
  await expect(
    menu.getByRole("group", { name: "Engine" }).getByRole("button", { name: "Claude Code" }),
  ).toHaveAttribute("aria-pressed", "true");
  const models = menu.getByRole("group", { name: "Model" });
  const effort = menu.getByRole("group", { name: "Effort" });
  // Claude Code's Fast model takes no effort, so the chip offers none (#550).
  await models.getByRole("button", { name: "Fast" }).click();
  await expectPillOn(models, "Fast");
  await expect(effort).toHaveCount(0);
  await expect(picker.locator(".chip-effort")).toHaveCount(0);
  await models.getByRole("button", { name: "Balanced" }).click();
  // The effort is a slider, with the name of its level at its right. It starts at the settings' level.
  const slider = effort.getByRole("slider", { name: "Effort" });
  await expect(slider).toHaveAttribute("aria-valuetext", "Medium");
  await expect(effort.locator(".effort-name")).toHaveText("Medium");
  await slider.press("ArrowLeft");
  await expect(slider).toHaveAttribute("aria-valuetext", "Low");
  await expect(effort.locator(".effort-name")).toHaveText("Low");
  await expect(picker.locator(".chip-effort")).toHaveText("· Low effort");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  // The chip is the one place that shows the model.
  await expect(picker).toContainText("Balanced");
  await expect(picker.locator(".chip-effort")).toHaveText("· Low effort");

  const composer = page.getByLabel("Message").first();
  await composer.fill("Hello Eva");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText(/Echo \d+: Hello Eva/);
  // The chip names the model that answered (#419).
  await expect(picker).toContainText("Balanced · Sonnet 5.5");
  await expect(picker.locator(".chip-effort")).toHaveText("· Low effort");
  // A chat refuses a new model while it is busy, and the vault sync after its turn keeps it busy.
  await waitUntilIdle(page, chatId);
  await picker.click();
  await expect(menu).toContainText("The engine is fixed after the first message");
  // The engine still shows its choice, turned off, so the menu keeps one shape (#1314).
  for (const name of ["Claude Code", "pi"])
    await expect(menu.getByRole("group", { name: "Engine" }).getByRole("button", { name })).toBeDisabled();
  await expectPillOn(menu.getByRole("group", { name: "Engine" }), "Claude Code");
  // A chat that opens locked, such as after a reload, still shows the engines and the reason.
  await page.keyboard.press("Escape");
  await page.reload();
  await picker.click();
  await expect(menu).toContainText("The engine is fixed after the first message");
  await expect(menu.getByRole("group", { name: "Engine" }).getByRole("button", { name: "pi" })).toBeDisabled();
  await expectPillOn(menu.getByRole("group", { name: "Engine" }), "Claude Code");
  // A new model loses the cache, so the menu says what the change costs (lesson 41, #545).
  await expect(menu).toContainText("reads the whole chat again");
  // The chip starts mid-row on a phone, and its menu still fits the screen.
  await expect(menu).toBeInViewport({ ratio: 1 });
  await menu.getByRole("group", { name: "Model" }).getByRole("button", { name: "Smart" }).click();
  // The old answer came from Sonnet, so the chip names the new choice, not the old answer.
  await expect(picker).toContainText("Smart");
  await expect(picker).not.toContainText("Sonnet");
  // The effort changes no history, so it changes after the first message too.
  // A drag over every stop saves the effort once, on release.
  const saves: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/effort")) saves.push(request.url());
  });
  const box = await slider.boundingBox();
  if (box === null) throw new Error("The effort slider has no box.");
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 12 });
  await expect(effort.locator(".effort-name")).toHaveText("Max");
  expect(saves).toHaveLength(0);
  await page.mouse.up();
  await expect(picker).toContainText("Smart");
  await expect(picker.locator(".chip-effort")).toHaveText("· Max effort");
  expect(saves).toHaveLength(1);
});

test("the effort slider saves one level at a time, and a failed save shows the chat's level again", async ({
  page,
}) => {
  await logIn(page);
  await newChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill("Hello Eva");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText(/Echo \d+: Hello Eva/);
  const picker = page.locator(".chip-picker > .chip");
  await picker.click();
  const effort = page.getByRole("dialog", { name: "Engine, model and effort" }).getByRole("group", { name: "Effort" });
  const slider = effort.getByRole("slider", { name: "Effort" });
  const name = effort.locator(".effort-name");

  // A slow save: the keys that come during it send only the newest level, after it. The first save
  // waits until the keys are pressed, so a slow machine cannot end it early.
  const sent: string[] = [];
  let releaseSave = (): void => undefined;
  const saveHeld = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  await page.route("**/effort", async (route) => {
    sent.push((route.request().postDataJSON() as { effort: string }).effort);
    await saveHeld;
    await route.continue();
  });
  // The new chat starts at Medium, so Low comes first.
  await slider.press("ArrowLeft");
  await expect(effort).toHaveAttribute("aria-busy", "true");
  // The menu closes and opens again during the save, and still waits for it.
  await page.keyboard.press("Escape");
  await picker.click();
  await expect(effort).toHaveAttribute("aria-busy", "true");
  await slider.press("ArrowRight");
  await slider.press("ArrowRight");
  await expect(name).toHaveText("High");
  releaseSave();
  await expect(picker.locator(".chip-effort")).toHaveText("· High effort");
  await expect(effort).toHaveAttribute("aria-busy", "false");
  await expect(name).toHaveText("High");
  expect(sent).toEqual(["low", "high"]);

  await page.unroute("**/effort");
  await page.route("**/effort", (route) => route.fulfill({ status: 500, body: "{}" }));
  const failed = page.waitForResponse("**/effort");
  await slider.press("ArrowRight");
  expect((await failed).status()).toBe(500);
  await expect(effort).toHaveAttribute("aria-busy", "false");
  await expect(name).toHaveText("High");
  await expect(slider).toHaveAttribute("aria-valuetext", "High");
});

test("a new schedule opens no setup card: it shows on the Schedules page at once (#855)", async ({ page }, info) => {
  await logIn(page);
  const id = `card-${info.project.name}`;
  const created = await page.request.post("/api/schedules", {
    data: { id, name: `Card ${info.project.name}`, at: "07:30", text: "Drink water." },
  });
  expect(created.status()).toBe(201);
  await page.goto("/#/schedules");
  await expect(page.getByRole("listitem", { name: `Card ${info.project.name}` })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.request.delete(`/api/schedules/${id}`);
});

test("the day line shows the time of a run and of now on hover", async ({ page }, info) => {
  // The day line places "now" by the server's time. Near midnight the mark sits at an edge of a
  // phone screen, so the hover misses it. Noon keeps it in the middle of the line.
  await page.route("**/api/schedules", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as { now: string };
    return route.fulfill({ response, json: { ...body, now: `${body.now.slice(0, 11)}12:00${body.now.slice(16)}` } });
  });
  await logIn(page);
  const id = `hover-${info.project.name}`;
  await page.request.post("/api/schedules", {
    data: { id, name: `Hover ${info.project.name}`, at: "00:00", text: "Hi." },
  });
  await page.goto("/#/schedules");
  const line = page.locator(".day-line");
  await expect(line.locator(".day-line-mark")).toHaveCount(0);
  await line.locator(".day-line-run").first().hover();
  await expect(line.locator(".day-line-mark").first()).toBeAttached();
  await line.locator(".day-line-now-hit").hover();
  await expect(page.getByRole("tooltip")).toHaveText(/^Now \(\d\d:\d\d\)$/);
  await page.request.delete(`/api/schedules/${id}`);
});

test("Project mode: search, a new clone with each repository and its branch, and a chat in a clone", async ({
  page,
}) => {
  await logIn(page);
  await openExampleApp(page);
  await expect(page.getByText("Projects/2025-03-02-1015-example-app")).toBeVisible();
  await expect(page.getByText("A web app for the client portal.")).toBeVisible();
  const card = await newCloneCard(page);
  // A clone holds every repository of the project, each with its own branch and state (issue 521).
  for (const repository of ["example-app", "remote"]) {
    const row = card.getByLabel(`Repository ${repository}`);
    await expect(row).toContainText("main");
    await expect(row.locator(".pill", { hasText: "Clean" })).toBeVisible();
  }
  // The card has no "New chat here": Eva picks the clone of a new chat.
  await expect(card.getByRole("button", { name: "New chat here" })).toHaveCount(0);
  await rightClickInView(card.locator(".clone-head").first());
  await expect(page.getByRole("menuitem", { name: "New chat here" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  const cloneName = await newProjectChat(page);
  await expect(page.locator(".main-header .sub")).toHaveText(
    `Example app › ${cloneName} · example-app: main · remote: main`,
  );
  // A received file goes into the clone as a copy, so a chat in a clone can attach one (#706).
  await expect(page.getByRole("button", { name: "Attach a file" })).toBeVisible();
  const composer = page.getByLabel("Message").first();
  await composer.fill("Fix the bug");
  await composer.press("Control+Enter");
  await answerInNewClone(page, "Fix the bug");
  // Project mode shows the same activity as Assistant mode.
  await expect(page.getByRole("button", { name: "Show 3 steps" }).first()).toHaveAttribute(
    "data-tooltip",
    "1 command, 1 tool",
  );
  await expectBackgroundTasks(page);

  // Another chat's tasks stay out of view. A project chat keeps the Assistant chat list unchanged.
  await page.getByRole("button", { name: "Example app", exact: true }).click();
  await newProjectChat(page);
  if (test.info().project.name === "desktop") {
    await expect(page.getByRole("complementary", { name: "This chat" })).toContainText("No background task runs now.");
  }
});

test("a clone has one chat, so a second new chat starts in another clone, and a right click deletes a clone after a strong warning", async ({
  page,
}) => {
  await logIn(page);
  await openExampleApp(page);
  const first = await newProjectChat(page);
  await page.getByRole("button", { name: "Example app", exact: true }).click();
  // The first chat has no message yet, so it keeps its clone.
  const second = await newProjectChat(page);
  expect(second).not.toBe(first);
  await page.getByRole("button", { name: "Example app", exact: true }).click();
  const firstCard = page.getByRole("region", { name: `Clone ${first}` });
  await expect(firstCard.locator(".clone-chat")).toHaveCount(1);
  await firstCard.locator(".clone-chat").click();
  await expect(page.locator(".main-header .sub")).toContainText(first);

  // A right click on a clone deletes it, after a strong warning about its chats.
  await page.getByRole("button", { name: "Example app", exact: true }).click();
  const secondCard = page.getByRole("region", { name: `Clone ${second}` });
  await expect(secondCard.locator(".clone-chat")).toHaveCount(1);
  await rightClickInView(secondCard.locator(".clone-head"));
  await page.getByRole("menuitem", { name: "Delete clone" }).click();
  const dialog = page.getByRole("dialog", { name: `Delete the clone ${second}` });
  await expect(dialog.locator(".callout.danger")).toContainText("1 chat");
  const remove = dialog.getByRole("button", { name: "Delete the clone and its chats" });
  await expect(remove).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(secondCard).toBeVisible();

  await rightClickInView(secondCard.locator(".clone-head"));
  await page.getByRole("menuitem", { name: "Delete clone" }).click();
  await dialog.getByLabel(/I understand/).check();
  await remove.click();
  await expect(dialog).toBeHidden();
  await expect(secondCard).toBeHidden();
});

test("a deleted project chat shows its project page again", async ({ page }) => {
  await logIn(page);
  await openExampleApp(page);
  await newProjectChat(page);
  await expect(page.getByText("Project mode")).toBeVisible();
  if (test.info().project.name === "phone") {
    // The crumbs and the mode chip leave the title room to read, on one row.
    const title = await page.getByRole("heading", { level: 1 }).boundingBox();
    const more = await page.getByRole("button", { name: "More actions" }).boundingBox();
    expect(title?.width ?? 0).toBeGreaterThanOrEqual(120);
    expect(Math.abs((title?.y ?? 0) - (more?.y ?? 0))).toBeLessThan(44);
  }
  await chooseFromMore(page, "Delete chat");
  await page
    .getByRole("dialog", { name: /^Delete “/ })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
});

test("the project list shows its shape while it reads, not that no project matches", async ({ page }) => {
  let answer = (): void => undefined;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/projects?*", async (route) => {
    await answered;
    await route.continue();
  });
  await logIn(page);
  await openProjects(page);
  const list = page.getByRole("navigation", { name: "Projects" });
  await expect(list.getByText("Loading the projects…")).toBeAttached();
  await expect(list.locator(".skeleton .project-card").first()).toBeVisible();
  await expect(list.getByText("No project matches.")).toHaveCount(0);
  answer();
  await expect(projectCard(page, /Example app/)).toBeVisible();
  await expect(list.locator(".skeleton")).toHaveCount(0);
});

test("a failed first read of the projects says so, and Try again reads them", async ({ page }) => {
  let failing = true;
  await page.route("**/api/projects?*", async (route) => {
    if (failing) await route.fulfill({ status: 500, json: { error: "The vault is busy." } });
    else await route.continue();
  });
  await logIn(page);
  await openProjects(page);
  const list = page.getByRole("navigation", { name: "Projects" });
  await expect(list.getByText("Eva could not read the projects.")).toBeVisible();
  await expect(list.getByText("No project matches.")).toHaveCount(0);
  failing = false;
  await list.getByRole("button", { name: "Try again" }).click();
  await expect(projectCard(page, /Example app/)).toBeVisible();
});

test("New project: the form creates a project and opens its page", async ({ page }, testInfo) => {
  const name = `Form app ${testInfo.project.name}`;
  await logIn(page);
  await openProjects(page);
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  await form.getByLabel("Project type").selectOption("software");
  // The demo has no GitHub login, so the form says what to set up instead of a send that fails.
  await expect(form.getByLabel(/Create a GitHub repository/)).toBeDisabled();
  await expect(form).toContainText("Log in to GitHub");
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Description").fill("Made from the form.");
  await form.getByLabel("Status").selectOption("paused");
  await form.getByLabel(/^Tags/).fill("demo form");
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.locator("main").getByRole("heading", { level: 1 })).toHaveText(name);
  await expect(page.locator("main")).toContainText("Made from the form.");
});

test("New project: a general project opens its page, and its chat works in the folder and takes files (#768)", async ({
  page,
}, testInfo) => {
  const name = `House ${testInfo.project.name}`;
  await logIn(page);
  await openProjects(page);
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  // General comes first and is picked. It offers a Drive folder, but no repository.
  await expect(form.getByLabel("Project type")).toHaveValue("general");
  await expect(form.getByLabel(/Create a GitHub repository/)).toHaveCount(0);
  await expect(form.getByLabel(/Create a Google Drive folder/)).toHaveCount(1);
  await form.getByLabel("Name").fill(name);
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(form).toHaveCount(0);
  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(name);
  await expect(main.getByRole("heading", { name: "Chats" })).toBeVisible();
  await expect(main.locator(".clone-chat")).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Repository setup" })).toHaveCount(0);
  await main.getByRole("button", { name: /New chat/ }).click();
  await page.getByRole("menuitem", { name: "In the project folder" }).click();
  const header = page.locator(".main-header");
  await expect(header.locator(".mode-chip-label")).toHaveText("Project");
  await expect(page.getByRole("button", { name: "Attach a file" })).toBeVisible();
  await page.getByRole("button", { name: name, exact: true }).first().click();
  if (testInfo.project.name === "phone") await page.getByRole("button", { name: "Back to the projects" }).click();
  const card = page.getByRole("navigation", { name: "Projects" }).getByRole("button", { name: new RegExp(name) });
  await expect(card).toContainText("General · 1 chat");
});

test("New project: a specialist opens its first chat, and its page lists its chats with no clone (#703)", async ({
  page,
}, testInfo) => {
  const name = `Coach ${testInfo.project.name}`;
  await logIn(page);
  await openProjects(page);
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  await form.getByLabel("Project type").selectOption("specialist");
  // A specialist keeps its work in the vault, so the form offers no repository and no Drive folder.
  await expect(form.getByLabel(/Create a GitHub repository/)).toHaveCount(0);
  await expect(form.getByLabel(/Create a Google Drive folder/)).toHaveCount(0);
  await form.getByLabel("Name").fill(name);
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(form).toHaveCount(0);
  const header = page.locator(".main-header");
  await expect(header.getByText("Specialist", { exact: true })).toBeVisible();
  await expect(header).not.toContainText("clone-");
  // Every chat takes files: a specialist's land in its project's received folder (#768).
  await expect(page.getByRole("button", { name: "Attach a file" })).toBeVisible();
  const composer = page.getByLabel("Message").first();
  await composer.fill("Plan my training week");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText("Plan my training week");
  await page.getByRole("button", { name: name, exact: true }).first().click();
  const main = page.locator("main");
  await expect(main.getByRole("heading", { name: "Chats" })).toBeVisible();
  await expect(main.getByRole("heading", { name: "Clones" })).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Repository setup" })).toHaveCount(0);
  await expect(main.locator(".clone-chat")).toHaveCount(1);
  // A phone shows the list as its own page.
  if (testInfo.project.name === "phone") await page.getByRole("button", { name: "Back to the projects" }).click();
  const card = page.getByRole("navigation", { name: "Projects" }).getByRole("button", { name: new RegExp(name) });
  await expect(card).toContainText("Specialist · 1 chat");
});

test("a Project chat marked as unread leaves for its project page, which shows it as unread (#1101)", async ({
  page,
}, testInfo) => {
  const name = `Reminder ${testInfo.project.name}`;
  await logIn(page);
  await openProjects(page);
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  await form.getByLabel("Project type").selectOption("specialist");
  await form.getByLabel("Name").fill(name);
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(form).toHaveCount(0);
  const composer = page.getByLabel("Message").first();
  await composer.fill("Keep this answer for later");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").first()).toContainText("Keep this answer for later");
  await waitUntilNewestChatSeen(page);

  await chooseFromMore(page, "Mark as unread");
  const main = page.locator("main");
  await expect(main.getByRole("heading", { name: "Chats" })).toBeVisible();
  const row = main.locator(".clone-chat");
  await expect(row.locator(".status-pill")).toHaveText("Unread");
  // An unread chat has nothing left to mark.
  await rightClickInView(row);
  const menu = page.getByRole("menu", { name: /^Actions of/ });
  await expect(menu.getByRole("menuitem", { name: "Rename" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Mark as unread" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Mark it as seen, so the shared demo keeps no unread chat.
  const sessions = (await (await page.request.get("/api/sessions")).json()) as { id: string; createdAt: string }[];
  const newest = sessions.reduce((a, b) => (a.createdAt > b.createdAt ? a : b));
  await page.request.post(`/api/sessions/${newest.id}/seen`, { data: { turnCount: 1 } });
});

test("New project: a failed read of the settings turns the steps off and says so", async ({ page }) => {
  await logIn(page);
  await openProjects(page);
  await page.route("**/api/settings", (route) => route.fulfill({ status: 500, json: { error: "Busy." } }));
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  await expect(form.getByLabel(/Create a Google Drive folder/)).toBeDisabled();
  await expect(form).toContainText("Eva could not read the settings.");
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
});

test("New project: the repository asks for a type and a visibility, and warns only when it applies", async ({
  page,
}) => {
  await logIn(page);
  await openProjects(page);
  // The demo has no GitHub login, so the page reads settings that say it has one.
  await page.route("**/api/settings", async (route) => {
    const settings = (await (await route.fetch()).json()) as { secretsSet: Record<string, boolean> };
    await route.fulfill({ json: { ...settings, secretsSet: { ...settings.secretsSet, githubToken: true } } });
  });
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  await form.getByLabel("Project type").selectOption("software");
  await form.getByLabel(/Create a GitHub repository/).check();
  await expect(form.getByLabel("Repository type")).toHaveValue("standard");
  await expect(form.getByLabel("Visibility")).toHaveValue("private");
  await expect(form).not.toContainText("CI minutes");
  await form.getByLabel("Repository type").selectOption("vibe-coded");
  await expect(form).toContainText("CI minutes");
  await form.getByLabel("Visibility").selectOption("public");
  await expect(form).not.toContainText("CI minutes");
  await expect(form).toContainText("Anyone can read the code of a public repository.");
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
});

test("New project: a failed step keeps the project and says why", async ({ page }) => {
  await page.route("**/api/projects", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    return route.fulfill({
      status: 201,
      json: { projectId: "2025-03-02-1015-example-app", github: { problem: "name already exists" }, drive: null },
    });
  });
  await logIn(page);
  await openProjects(page);
  await page.getByRole("button", { name: "New project" }).click();
  const form = page.getByRole("dialog", { name: "New project" });
  await form.getByLabel("Name").fill("Example app");
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(form.getByRole("status")).toHaveText("Eva could not create the GitHub repository: name already exists");
  await form.getByRole("button", { name: "Open the project" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.locator("main").getByRole("heading", { level: 1 })).toHaveText("Example app");
});

test("the project page says that the clones load, not that there are none", async ({ page }) => {
  await logIn(page);
  let release = (): void => undefined;
  const answered = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/projects/*/clones", async (route) => {
    await answered;
    await route.continue();
  });
  await openProjects(page);
  await page.getByLabel("Search projects").fill("example");
  await projectCard(page, /Example app/).click();
  await expect(page.getByText("Loading the clones…")).toBeVisible();
  await expect(page.locator("main").getByText(/^No clones yet\./)).toHaveCount(0);
  release();
  await expect(page.getByText("Loading the clones…")).toHaveCount(0);
});

test("the project page shows the facts, the quick links and a clones section", async ({ page }) => {
  await logIn(page);
  await openExampleApp(page);
  const facts = page.getByRole("region", { name: "Project facts" });
  // A date shows in the language of the browser, so the test finds it by the value of the file.
  await expect(facts.locator('time[datetime="2025-03-02T10:15"]')).toBeVisible();
  await expect(facts.getByText("Deadline", { exact: true })).toBeVisible();
  await expect(facts.getByText("#web")).toBeVisible();
  const design = facts.getByRole("link", { name: /Figma/ });
  await expect(design).toHaveAttribute("href", "https://www.figma.com/file/example-app");
  const repository = facts.getByRole("link", { name: /github\.com\/example-owner\/example-app/ });
  await expect(repository).toHaveAttribute("href", "https://github.com/example-owner/example-app");
  await expect(repository).toHaveAttribute("target", "_blank");
  // The result has its own chip, and no second place in the facts.
  const result = facts.getByRole("link", { name: /^Result/ });
  await expect(result).toHaveAttribute("href", "https://example-owner.github.io/example-app");
  await expect(facts.getByText("Result", { exact: true })).toHaveCount(0);
  // A local remote has no web page, so it stays plain text.
  await expect(facts.getByRole("link")).toHaveCount(4);
  await expect(page.getByRole("region", { name: "Clones" }).getByRole("button", { name: "New clone" })).toBeVisible();

  await facts.getByRole("link", { name: "Open in Files" }).click();
  await expect(page).toHaveURL(/#\/files\/Projects\/2025-03-02-1015-example-app$/);
  await expect(page.getByRole("link", { name: /AGENTS\.md/ }).first()).toBeVisible();
});

test("a failed read of the clones does not say that the project has none", async ({ page }) => {
  await logIn(page);
  await page.route("**/api/projects/*/clones", (route) => route.fulfill({ status: 500, body: "{}" }));
  await openExampleApp(page);
  const clones = page.getByRole("region", { name: "Clones" });
  await expect(clones.getByText(/^A new clone is another copy/)).toBeVisible();
  await expect(page.locator("main").getByText(/^No clones yet\./)).toHaveCount(0);
});

test("the address #/chat/<id> opens a Project chat in its clone, and the address of its fork opens that fork", async ({
  page,
}) => {
  const title = `Forked project work (${test.info().project.name})`;
  await logIn(page);
  await openExampleApp(page);
  await newProjectChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill(title);
  await composer.press("Control+Enter");
  await answerInNewClone(page, title);
  const chatId = await chatIdNamed(page, title);
  await waitUntilIdle(page, chatId);
  await page.goto("/");
  await expect(page.getByRole("button", { name: chatsButton })).toHaveAttribute("aria-current", "page");
  await page.goto(`/#/chat/${chatId}`);
  await expect(page.getByRole("button", { name: projectsButton })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".message.user").first()).toContainText(title);
  await expect(page.getByText("Project mode")).toBeVisible();

  await page.getByRole("button", { name: "Retry" }).first().click();
  // A Project chat asks where the retry runs and from which files (issue 523).
  const choices = page.getByRole("dialog", { name: "Retry this answer" });
  await expect(choices.getByRole("button", { name: /^Undo and retry here/ })).toBeVisible();
  await expect(choices.getByRole("button", { name: /^Retry in a new clone/ })).toBeVisible();
  await choices.getByRole("button", { name: /^Retry here/ }).click();
  await expect(choices).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Branches from the start" })).toContainText("Fork 1");
  let forkId: string | undefined;
  await expect
    .poll(async () => {
      const sessions = (await (await page.request.get("/api/sessions")).json()) as { id: string; parentId: string }[];
      forkId = sessions.find((session) => session.parentId === chatId)?.id;
      return forkId;
    })
    .toBeDefined();

  await page.goto("/");
  await page.goto(`/#/chat/${forkId ?? ""}`);
  await expect(page.getByText("Project mode")).toBeVisible();
  await expect(page.locator(".message.user").first()).toContainText(title);
});

test("a fork of a project chat in a new clone opens there, and names the chat it came from", async ({ page }) => {
  // Not "new clone": other tests find the New clone button by that name.
  const title = `Fork with the files at an answer (${test.info().project.name})`;
  await logIn(page);
  await openExampleApp(page);
  await newProjectChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill(title);
  await composer.press("Control+Enter");
  await answerInNewClone(page, title);
  const chatId = await chatIdNamed(page, title);
  await waitUntilIdle(page, chatId);
  await page.getByRole("button", { name: "Fork", exact: true }).first().click();
  const choices = page.getByRole("dialog", { name: "Fork at this answer" });
  await expect(choices.getByRole("button", { name: /^This clone/ })).toBeVisible();
  await choices.getByRole("button", { name: /^New clone at this answer/ }).click();
  // The fork is the first chat of its clone, so the page opens it.
  await expect(page.locator(".forked-from")).toContainText(`Forked from ${title} in clone-`);
  await expect(page.locator(".message.user")).toHaveCount(0);
});

test("the address of a fork opens that fork, even when another branch is newer", async ({ page }) => {
  await logIn(page);
  const chatId = await chatIdNamed(page, await newAnsweredChat(page, "Linked fork"));
  await waitUntilIdle(page, chatId);
  await page.getByRole("button", { name: "Retry" }).first().click();
  const start = page.getByRole("group", { name: "Branches from the start" });
  await expect(start).toContainText("Fork 1 · 2 of 2");
  let forkId = "";
  await expect
    .poll(async () => {
      const sessions = (await (await page.request.get("/api/sessions")).json()) as { id: string; parentId: string }[];
      forkId = sessions.find((session) => session.parentId === chatId)?.id ?? "";
      return forkId;
    })
    .not.toBe("");
  await waitUntilIdle(page, forkId);

  // A new answer on the main line makes it the newest branch.
  await start.getByRole("button", { name: "Previous branch" }).click();
  const composer = page.getByLabel("Message").first();
  await composer.fill("Newer on the main line");
  await composer.press("Control+Enter");
  await expect(page.locator(".message.answer").nth(1)).toContainText("Newer on the main line");
  await waitUntilIdle(page, chatId);

  // Another chat is open, so the link changes the chat and the branch in one step.
  await clickNewChat(page);
  await page.goto(`/#/chat/${forkId}`);
  await expect(start).toContainText("Fork 1 · 2 of 2");
});

test("Project mode: the repository setup shows each item's light; Fix runs a direct fix, or opens a chat", async ({
  page,
}) => {
  await logIn(page);
  await openExampleApp(page);
  const openSetup = async (): Promise<Locator> => {
    await page.getByRole("button", { name: "Repository setup" }).click();
    await expect(page.getByRole("heading", { name: "Example app · Repository setup" })).toBeVisible();
    return page.getByRole("region", { name: "example-owner/example-app" });
  };
  let report = await openSetup();
  // The local remote is not on GitHub, so its report only says why.
  await expect(page.getByText("Only a repository on GitHub has a setup report.")).toBeVisible();
  // A repository with no type has no report until the person picks one. The other browser run may
  // have picked it already, so the choice is made each time.
  await report.getByLabel("Repository type").selectOption("vibe-coded");
  await expect(
    report.locator(".setup-item", { hasText: "Malware alerts" }).getByRole("img", { name: "Not checked" }),
  ).toBeVisible();
  // Eva copies a skill herself, so its Fix opens no chat.
  const skill = report.locator(".setup-item", { hasText: "Skill write-commit" });
  await expect(skill.getByRole("img", { name: "Missing" })).toBeVisible();
  await skill.getByRole("button", { name: "Fix Skill write-commit now" }).click();
  await expect(page.getByRole("heading", { name: "Example app · Repository setup" })).toBeVisible();
  report = page.getByRole("region", { name: "example-owner/example-app" });
  // The demo branch requires checks, so the copy waits in a pull request with auto-merge.
  await expect(
    report.getByText(
      "Skill write-commit: Eva opened the pull request https://github.com/example-owner/example-app/pull/1.",
      { exact: false },
    ),
  ).toBeVisible();
  await expect(report.getByRole("link", { name: "https://github.com/example-owner/example-app/pull/1" })).toBeVisible();
  // Git hooks depend on the project's stack, so a coding agent adds them.
  const hooks = report.locator(".setup-item", { hasText: "Git hooks" });
  await hooks.getByRole("button", { name: "Fix Git hooks in a new chat" }).click();
  // The fix waits in the box of a new chat with Eva. The person sends it.
  await expect(page).toHaveURL(/#\/chats\/new$/);
  const box = page.getByRole("region", { name: "New chat", exact: true }).getByRole("textbox", { name: "Message" });
  await expect(box).toHaveValue(/^@project:2025-03-02-1015-example-app In example-owner\/example-app, add git hooks/);
  // Other tests share the New chat page, so its text goes away.
  await box.fill("");

  await openExampleApp(page);
  report = await openSetup();
  await report.getByRole("button", { name: /Fix all/ }).click();
  await expect(page).toHaveURL(/#\/chats\/new$/);
  await expect(box).toHaveValue(/^@project:2025-03-02-1015-example-app /);
  await expect(box).toHaveValue(/Open one pull request for all the file changes\./);
  // Eva turned auto-merge on herself, so the chat gets only the rest.
  await expect(box).not.toHaveValue(/allow_auto_merge=true/);
  await expect(box).toHaveValue(/add git hooks/);
  await box.fill("");
});

test("the Status and Use chips filter the list together (#885, #889)", async ({ page }) => {
  await logIn(page);
  await openProjects(page);
  const status = page.getByRole("group", { name: "Status", exact: true });
  const use = page.getByRole("group", { name: "Use", exact: true });
  // Each row starts with its name, and has no All chip.
  await expect(status).toContainText(/^Status/);
  await expect(use).toContainText(/^Use/);
  await expect(
    page.getByRole("navigation", { name: "Projects" }).getByRole("button", { name: "All", exact: true }),
  ).toHaveCount(0);
  await expect(status.getByRole("button", { name: "Active" })).toHaveAttribute("aria-pressed", "true");
  for (const name of ["In use", "Not in use"]) {
    await expect(use.getByRole("button", { name, exact: true })).toHaveAttribute("aria-pressed", "true");
  }
  await expect(projectCard(page, /Example app/)).toBeVisible();
  await expect(projectCard(page, /Old tool/)).toHaveCount(0);
  // The person can pick more than one status.
  await status.getByRole("button", { name: "Closed" }).click();
  await expect(projectCard(page, /Old tool/)).toBeVisible();
  await expect(projectCard(page, /Example app/)).toBeVisible();
  await status.getByRole("button", { name: "Active" }).click();
  await expect(projectCard(page, /Example app/)).toHaveCount(0);
  // No status on shows the projects with no status. Every demo project has one.
  await status.getByRole("button", { name: "Closed" }).click();
  await expect(status.getByRole("button", { name: "Closed" })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("No project matches.")).toBeVisible();
  // Every status on filters nothing.
  for (const name of ["Active", "Paused", "Closed"]) await status.getByRole("button", { name }).click();
  await expect(projectCard(page, /Old tool/)).toBeVisible();
  await expect(projectCard(page, /Garden plan/)).toBeVisible();
  await use.getByRole("button", { name: "Not in use" }).click();
  await expect(projectCard(page, /Family recipes/)).toBeVisible();
  await expect(projectCard(page, /Example app/)).toHaveCount(0);
  await use.getByRole("button", { name: "Not in use" }).click();
  await use.getByRole("button", { name: "In use", exact: true }).click();
  await expect(projectCard(page, /Family recipes/)).toHaveCount(0);
  await expect(projectCard(page, /Example app/)).toBeVisible();
  // No Use chip on shows the projects with no in-use value: the ones not in use.
  await use.getByRole("button", { name: "Not in use" }).click();
  await expect(projectCard(page, /Family recipes/)).toHaveCount(0);
  await expect(projectCard(page, /Example app/)).toBeVisible();
  // A status word typed in the search wins over the chips.
  await page.getByLabel("Search projects").fill("status:in-use");
  await expect(projectCard(page, /Family recipes/)).toBeVisible();
  await expect(projectCard(page, /Old tool/)).toHaveCount(0);
});

test("the tag chips show only the projects with that tag", async ({ page }) => {
  await logIn(page);
  await openProjects(page);
  await showEveryStatus(page);
  await expect(projectCard(page, /Old tool/)).toBeVisible();
  const web = page.getByRole("group", { name: "Tag" }).getByRole("button", { name: "#web" });
  await web.click();
  await expect(projectCard(page, /Example app/)).toBeVisible();
  await expect(projectCard(page, /Old tool/)).toHaveCount(0);
  await web.click();
  await expect(projectCard(page, /Old tool/)).toBeVisible();
  // A tag word typed in the search wins over the chip.
  await web.click();
  await page.getByLabel("Search projects").fill("#legacy");
  await expect(projectCard(page, /Old tool/)).toBeVisible();
  await expect(projectCard(page, /Example app/)).toHaveCount(0);
});

test("a project with a bad front matter field shows its warnings", async ({ page }) => {
  await logIn(page);
  await openProjects(page);
  const project = projectCard(page, /Broken notes/);
  await expect(project).toContainText("1 warning");
  await project.click();
  await expect(page.getByRole("list", { name: "Warnings of Broken notes" })).toHaveText("repos must be a list of URLs");
});

test("on a phone, the project list is the page, and Back to the projects returns to it", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  await logIn(page);
  await page.getByRole("button", { name: projectsButton }).click();
  // No tap on the menu: with no project open, the list is already on the screen.
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  await expect(projectCard(page, /Example app/)).toBeVisible();
  expect(Math.min(...(await tapHeights(page.locator("button:visible"))))).toBeGreaterThanOrEqual(36);
  await expectSmallPills(page.locator(".filter-chip:visible"));
  await projectCard(page, /Example app/).click();
  await expect(page.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.getByRole("button", { name: "Back to the projects" }).click();
  await expect(projectCard(page, /Example app/)).toBeVisible();
});

test("on a phone, the Statistics button of the list opens the statistics, and Back returns to the list (#878)", async ({
  page,
}) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  await logIn(page);
  await page.getByRole("button", { name: projectsButton }).click();
  await page.getByRole("button", { name: "Statistics" }).click();
  await expect(page).toHaveURL(/#\/projects\/stats$/);
  await expect(page.getByRole("heading", { level: 1, name: "Statistics" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Timeline" })).toBeVisible();
  const chart = page.getByRole("region", { name: "By month" });
  await expect(chart).toBeVisible();
  // A tap on a month shows its numbers in the legend.
  await chart.getByRole("button", { name: /^1 / }).first().click();
  await expect(chart.locator(".month-chart-day")).toHaveText(/^1 [A-Z][a-z]{2} \d{4}$/);
  await page.getByRole("combobox", { name: "Time range" }).selectOption("custom");
  await expect(page.getByLabel("First day")).toBeVisible();
  await expect(page.getByLabel("Last day")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.getByRole("button", { name: "Back to the projects" }).click();
  await expect(projectCard(page, /Example app/)).toBeVisible();
});

test("on a computer, Back to the projects shows the home page, and its timeline opens a project (#840)", async ({
  page,
}) => {
  test.skip(test.info().project.name === "phone", "A phone shows the list as the home page.");
  await logIn(page);
  await openExampleApp(page);
  await page.getByRole("button", { name: "Back to the projects" }).click();
  const timeline = page.getByRole("region", { name: "Timeline" });
  await expect(timeline).toBeVisible();
  await expect(page.getByRole("region", { name: "Recent" })).toBeVisible();
  // Each status is a chip of the legend, and only Active is on at first (#881).
  const legend = timeline.getByRole("group", { name: "Legend" });
  await expect(legend.getByRole("button")).toHaveCount(3);
  await expect(legend.getByRole("button", { name: "Show the active projects" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const garden = timeline.getByRole("button", { name: "Garden plan, Paused" });
  await expect(garden).toHaveCount(0);
  await legend.getByRole("button", { name: "Show the paused projects" }).click();
  await expect(garden).toBeVisible();
  // A project in use shows only when its status is on, and its bar says In use (#859).
  const oldTool = timeline.getByRole("button", { name: "Old tool, Closed" });
  const recipes = timeline.getByRole("button", { name: "Family recipes, Closed, In use" });
  await expect(oldTool).toHaveCount(0);
  await expect(recipes).toHaveCount(0);
  await legend.getByRole("button", { name: "Show the closed projects" }).click();
  await expect(recipes).toBeVisible();
  // A project that closed before the range has no bar in it.
  await expect(oldTool).toHaveCount(0);
  await legend.getByRole("button", { name: "Show the closed projects" }).click();
  await expect(oldTool).toHaveCount(0);
  await expect(recipes).toHaveCount(0);
  // The range starts at the last 12 months, and the picker changes it (#878).
  const startedLine = page.getByText(/^In [^:]+: \d+ projects? started\.$/);
  await expect(startedLine).toHaveText(/^In the last 12 months: /);
  await expect(
    page.getByRole("region", { name: "By month" }).getByRole("button", { name: /^1 [A-Z][a-z]{2} \d{4}: / }),
  ).toHaveCount(13);
  await page.getByRole("combobox", { name: "Time range" }).selectOption("all");
  await expect(startedLine).toHaveText(/^In all: /);
  await timeline.getByRole("button", { name: /Example app/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
});

test("a timeline row shows its dates in a tooltip, on a hover and on a long press (#893)", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "A long press is checked once, with dispatched touch events.");
  await logIn(page);
  await page.goto("/#/projects/stats");
  const timeline = page.getByRole("region", { name: "Timeline" });
  await timeline
    .getByRole("group", { name: "Legend" })
    .getByRole("button", { name: "Show the closed projects" })
    .click();
  const recipes = timeline.getByRole("button", { name: "Family recipes, Closed, In use" });
  const tooltip = page.getByRole("tooltip");
  const words = /^Family recipesClosed · In use\d{1,2} [A-Z][a-z]{2} 2024 – \d{1,2} [A-Z][a-z]{2} \d{4} · \d+ /;
  await recipes.hover();
  await expect(tooltip).toHaveText(words);
  await page.mouse.move(0, 0);
  await expect(tooltip).toHaveCount(0);

  // A phone has no hover: a long press shows the tooltip, and its lift does not open the project.
  const longPress = (holdMs: number): Promise<void> =>
    recipes.evaluate(async (row, wait) => {
      const box = row.getBoundingClientRect();
      const init = {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        isPrimary: true,
        clientX: box.x + 10,
        clientY: box.y + 5,
      };
      row.dispatchEvent(new PointerEvent("pointerdown", init));
      await new Promise((resolve) => setTimeout(resolve, wait));
      row.dispatchEvent(new PointerEvent("pointerup", init));
      row.dispatchEvent(new MouseEvent("click", init));
    }, holdMs);
  await longPress(700);
  await expect(tooltip).toHaveText(words);
  await expect(page).toHaveURL(/#\/projects\/stats$/);
  // A short tap still opens the project.
  await longPress(0);
  await expect(page.getByRole("heading", { level: 1, name: "Family recipes" })).toBeVisible();
});

test("on a phone, Back goes from a clone's chat to its project, then to the project list", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  await logIn(page);
  await openExampleApp(page);
  await newProjectChat(page);
  await expect(page).toHaveURL(/#\/projects\/2025-03-02-1015-example-app\/chat\/[^/]+$/);
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
  await expect(page).toHaveURL(/#\/projects\/2025-03-02-1015-example-app$/);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  await expect(projectCard(page, /Example app/)).toBeVisible();
});

test("on a phone, the arrow of a clone's chat opens its project, and Back does not return to the chat", async ({
  page,
}) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  await logIn(page);
  await openExampleApp(page);
  await newProjectChat(page);
  // The chat has a page above it, so the arrow replaces the list button.
  await expect(page.getByRole("button", { name: "Show the list" })).toHaveCount(0);
  await page.getByRole("button", { name: "Back to the project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
  // The arrow stepped back, so the history did not grow: Back now leaves the project.
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
});

test("a reload keeps the open project page and its chat", async ({ page }) => {
  await logIn(page);
  await openExampleApp(page);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
  await newProjectChat(page);
  await page.reload();
  await expect(page.getByText("Project mode")).toBeVisible();
  await expect(page.locator(".main-header .sub")).toContainText("Example app ›");
});

test("on a phone, Back closes the chat list, and Back from a chat that the list opened shows the list again", async ({
  page,
}) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  await logIn(page);
  const first = await newChat(page);
  await newChat(page);
  const list = page.getByRole("navigation", { name: "Chats" });
  await page.getByRole("button", { name: /^Show the list/ }).click();
  await expect(list).toBeVisible();
  await page.goBack();
  await expect(list).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await page.getByRole("button", { name: /^Show the list/ }).click();
  await list.locator(`.list-item`).nth(1).click();
  await expect(list).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`#/chats/${first}$`));
  await page.goBack();
  await expect(list).toBeVisible();
  await page.goBack();
  await expect(list).toBeHidden();
});

test("Back closes a menu or a dialog first, and the page stays", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const address = page.url();
  await page.getByRole("button", { name: "More actions" }).click();
  const menu = page.getByRole("menu", { name: "Chat actions" });
  await expect(menu).toBeVisible();
  await page.goBack();
  await expect(menu).toHaveCount(0);
  expect(page.url()).toBe(address);

  await chooseFromMore(page, "Delete chat");
  const question = page.getByRole("dialog", { name: /^Delete “/ });
  await expect(question).toBeVisible();
  await page.goBack();
  await expect(question).toHaveCount(0);
  expect(page.url()).toBe(address);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New chat");

  // A dialog that closes with its own button leaves no entry, so one Back leaves the chat.
  await chooseFromMore(page, "Delete chat");
  await question.getByRole("button", { name: "Keep" }).click();
  await expect(question).toHaveCount(0);
  await page.goBack();
  await expect(page).not.toHaveURL(address);
});

test("Back with a rename that is not saved asks first, and Stay keeps the dialog for the next Back", async ({
  page,
}) => {
  await logIn(page);
  await newChat(page);
  await chooseFromMore(page, "Rename");
  const rename = page.getByRole("dialog", { name: "Rename chat" });
  await rename.getByLabel("Chat title").fill("A new title");
  await page.goBack();
  const ask = page.getByRole("dialog", { name: "Unsaved changes" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Stay" }).click();
  await expect(rename).toBeVisible();
  await page.goBack();
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: /^Discard/ }).click();
  await expect(rename).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New chat");
});

test("Settings: the back arrow returns to the page before, so Back then leaves Settings", async ({ page }) => {
  await logIn(page);
  const before = page.url();
  await openSettings(page, "Personalize");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
  await page.goBack();
  // On a phone, Settings opens from the home page, so Back returns there (#761).
  expect(page.url()).toBe(test.info().project.name === "desktop" ? before : `${before}#/home`);
});

test("on a short phone, a long project list scrolls, and no card cuts its text", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  // A screen shorter than the list makes the flex column squeeze each card to the 44 px of a button.
  await page.setViewportSize({ width: 375, height: 360 });
  await logIn(page);
  await page.getByRole("button", { name: projectsButton }).click();
  await expect(projectCard(page, /Example app/)).toBeVisible();
  const cut = await page
    .locator(".project-card")
    .evaluateAll((cards) => cards.filter((card) => card.scrollHeight > card.clientHeight + 1).length);
  expect(cut).toBe(0);
});

test("Settings: the vault Test button checks the remote, and Log out ends the session", async ({ page }) => {
  // The check waits until the test lets it go, so the test sees the wait.
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/checks/*", async (route) => {
    await released;
    await route.continue();
  });
  await logIn(page);
  await openSettings(page, "Vault and sync");
  const vaultRow = page.locator(".check-row", { hasText: "Vault repository" });
  await vaultRow.getByRole("button", { name: "Test" }).click();
  await expect(vaultRow.getByRole("progressbar", { name: "Testing the vault repository…" })).toBeVisible();
  release();
  await expect(vaultRow.getByRole("img", { name: "Passed" })).toBeVisible();
  await expect(vaultRow.getByRole("progressbar")).toHaveCount(0);
  // Log out sits on the Browsers card, because it ends only this browser's login.
  await openSettings(page, "Devices");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Log out of this browser" }).click();
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
});

test("Settings: the rules for chat names save with Save and load again (issue 50)", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "Personalize");
  try {
    await page.getByLabel("Rules for chat names").fill("Lead every name with an emoji.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await page.reload();
    // The address keeps the page, so the reload opens Personalize again.
    await expect(page.getByLabel("Rules for chat names")).toHaveValue("Lead every name with an emoji.");
  } finally {
    // Rules would make every later first message start a model call, so later tests start without them.
    await page.evaluate(() =>
      fetch("/api/chat-names", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rules: "" }),
      }),
    );
  }
});

test("Settings: Eva's rules show formatted, save from the plain text, and restore the default after a backup", async ({
  page,
}) => {
  await logIn(page);
  await openSettings(page, "Personalize");
  const card = page.getByRole("region", { name: "Eva's rules" });
  await expect(card.getByRole("heading", { name: "You are Eva" })).toBeVisible();
  await expect(card).toContainText("A project chat never uses them");
  // The person's rules and the built-in rules each have their own frame, so the person sees where each ends.
  const own = card.getByRole("region", { name: "Your rules" });
  await expect(own.getByRole("heading", { name: "You are Eva" })).toBeVisible();
  await expect(own).not.toContainText("Eva's built-in rules");
  await expect(card.locator("details.rules-box.built-in")).toContainText("Eva's built-in rules");
  // The diff reads from the default to the person's rules: the demo keeps one line and drops the rest.
  const diff = card.locator("details.rules-diff");
  await diff.getByText("How your rules differ from the default").click();
  await expect(diff.locator(".diff .added")).toContainText("You are Eva");
  await expect(diff.locator(".diff .removed").first()).toContainText("Your rules for Eva");
  await expect(diff.locator(".diff .added .visually-hidden")).toHaveText("Added:");
  try {
    await card.getByRole("button", { name: "Edit" }).click();
    await card.getByLabel("Rules in Markdown").fill("# Be brief\n\nAnswer in one sentence.\n");
    await card.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "New chats with Eva use the new rules." })).toBeVisible();
    await expect(card.getByRole("heading", { name: "Be brief" })).toBeVisible();
    // The new rules share an empty line with the default. Its row keeps the mark column, so the text lines up.
    await expect(diff.locator(".diff .same .mark").first()).toBeAttached();

    await card.getByRole("button", { name: "Restore the default" }).click();
    const dialog = page.getByRole("dialog", { name: "Restore the default rules" });
    await expect(dialog.getByRole("checkbox")).toBeChecked();
    await dialog.getByRole("button", { name: "Save a backup and restore" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Your old rules are in .eva/assistant.backup-" }),
    ).toBeVisible();
    await expect(card.getByRole("heading", { name: "Behaviour" })).toBeVisible();
    await expect(diff).toContainText("Your rules are the same as the default.");
    await expect(diff.locator(".diff")).toHaveCount(0);
  } finally {
    // Later tests expect the demo vault's own rules.
    await page.evaluate(async () => {
      const current = (await (await fetch("/api/assistant-rules")).json()) as { version: string };
      await fetch("/api/assistant-rules", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: current.version, text: "# You are Eva\n" }),
      });
    });
  }
});

test("Settings: Use Eva from any device installs Tailscale, then shares the address", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "Access");
  const section = page.getByRole("region", { name: "Use Eva from any device" });
  await expect(section).toContainText("Install Tailscale on the phone or computer.");
  // The demo is shared by every browser of the run, so another one may have installed it already.
  const install = section.getByRole("button", { name: "Install Tailscale" });
  // A short click try: the button is gone once the install ends, and the page reads the status every 3 seconds.
  await install.click({ timeout: 2_000 }).catch(() => undefined);
  await expect(section.getByRole("link", { name: "https://eva.example-tailnet.ts.net" })).toBeVisible();
  await expect(section.getByRole("img", { name: "QR code of https://eva.example-tailnet.ts.net" })).toBeVisible();
  await expect(section).toContainText("owner@example.com");
  await expect(section.getByRole("button", { name: "Copy" })).toBeVisible();
});

test("Settings: Log out every device ends this login too", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "Devices");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Log out every device" }).click();
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
});

test("Settings: a token saves write-only, shows as saved, and can be removed", async ({ page }) => {
  await logIn(page);
  // A failed earlier run must not leave a token for this one.
  await page.request.delete("/api/secrets/githubToken");
  await openSettings(page, "Connections");
  const field = page.getByLabel("GitHub token", { exact: true });
  await expect(page.getByText("No GitHub token is saved.")).toBeVisible();
  await field.fill("ghp_e2e-example-token");
  await page.getByRole("button", { name: "Save the GitHub token" }).click();
  // A saved token is a done login: the card says so, and hides the steps and the field.
  const loggedIn = page.getByRole("group", { name: "GitHub login" });
  await expect(loggedIn).toContainText("You are logged in to GitHub.");
  await expect(field).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Log in with GitHub" })).toHaveCount(0);
  const notice = page.getByRole("status").filter({ hasText: "Restart Eva" });
  await expect(notice).toBeVisible();
  // The note asks for a restart. No chat runs, so one tap restarts Eva and asks nothing more.
  // The browser plays the restart, so the shared test server keeps running.
  let restarts = 0;
  await page.route("**/api/restart", async (route) => {
    restarts += 1;
    await route.fulfill({ status: 202, json: { restarting: true } });
  });
  await notice.getByRole("button", { name: "Restart Eva" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Eva restarted." })).toBeVisible();
  expect(restarts).toBe(1);
  await expect(page.getByRole("alertdialog", { name: "Restart Eva" })).toHaveCount(0);
  await page.reload();
  await expect(loggedIn).toContainText("You are logged in to GitHub.");
  expect(await page.content()).not.toContain("e2e-example-token");
  // Log in again shows the steps and the field, and Keep the current login hides them again.
  await loggedIn.getByRole("button", { name: "Log in again" }).click();
  await expect(page.getByText("A GitHub token is saved.")).toBeVisible();
  await page.getByRole("button", { name: "Keep the current login" }).click();
  // A new pasted token is a new login too, so the card shows as logged in again.
  await loggedIn.getByRole("button", { name: "Log in again" }).click();
  await field.fill("ghp_e2e-example-token");
  await page.getByRole("button", { name: "Save the GitHub token" }).click();
  await expect(loggedIn).toBeVisible();
  // Log out asks first, with a warning, and Cancel keeps the login.
  await loggedIn.getByRole("button", { name: "Log out of GitHub" }).click();
  const logOut = page.getByRole("dialog", { name: "Log out of GitHub" });
  await expect(logOut).toContainText("Eva removes the GitHub token from this machine.");
  await logOut.getByRole("button", { name: "Cancel" }).click();
  await expect(logOut).toHaveCount(0);
  await expect(loggedIn).toBeVisible();
  await loggedIn.getByRole("button", { name: "Log out of GitHub" }).click();
  await logOut.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Logged out of GitHub." })).toBeVisible();
  await expect(page.getByText("No GitHub token is saved.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Log in with GitHub" })).toBeVisible();
});

test("Settings: each engine has a Test that runs a tiny real prompt", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "AI engines");
  const claudeRow = page.locator(".check-row", { hasText: "Test the Claude Code token" });
  await claudeRow.getByRole("button", { name: "Test" }).click();
  await expect(claudeRow.getByRole("img", { name: "Passed" })).toBeVisible();
  await expect(claudeRow).toContainText("Claude Code answered:");
  const piRow = page.locator(".check-row", { hasText: "Test pi" });
  await piRow.getByRole("button", { name: "Test" }).click();
  // The demo server has only the scripted Claude Code engine.
  await expect(piRow.getByRole("img", { name: "Failed" })).toBeVisible();
  await expect(piRow).toContainText("Eva did not find pi on this machine.");
  await openSettings(page, "Connections");
  await expect(page.getByText("Telegram is not set up: save a bot token.")).toBeVisible();
  await openSettings(page, "Access");
  await expect(page.getByText("Only the Tailscale account that owns this machine.")).toBeVisible();
});

test("Settings: the model and the effort of each mode save at once, and a new Assistant chat starts with its own (#550, #1261)", async ({
  page,
}) => {
  await logIn(page);
  try {
    await openSettings(page, "AI engines");
    await page.getByLabel("Model for Assistant chats").selectOption("sonnet");
    await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    // The status already says "Saved.", so the reload waits for the save itself.
    const effortSaved = page.waitForResponse(
      (response) => response.url().endsWith("/api/settings") && response.request().method() === "PUT",
    );
    await page.getByLabel("Effort for Assistant chats").selectOption("high");
    await effortSaved;
    const projectSaved = page.waitForResponse(
      (response) => response.url().endsWith("/api/settings") && response.request().method() === "PUT",
    );
    await page.getByLabel("Model for Project chats").selectOption("haiku");
    await projectSaved;
    const projectEffortSaved = page.waitForResponse(
      (response) => response.url().endsWith("/api/settings") && response.request().method() === "PUT",
    );
    await page.getByLabel("Effort for Project chats").selectOption("low");
    await projectEffortSaved;
    await page.reload();
    await expect(page.getByLabel("Model for Assistant chats")).toHaveValue("sonnet");
    await expect(page.getByLabel("Effort for Assistant chats")).toHaveValue("high");
    await expect(page.getByLabel("Model for Project chats")).toHaveValue("haiku");
    await expect(page.getByLabel("Effort for Project chats")).toHaveValue("low");
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("button", { name: /^Chats/ })
      .click();
    await newChat(page);
    const picker = page.locator(".chip-picker > .chip");
    await expect(picker).toContainText("Balanced");
    await expect(picker.locator(".chip-effort")).toHaveText("· High effort");
  } finally {
    // Later tests share the demo vault.
    await page.request.put("/api/settings", {
      data: {
        engines: {
          defaultModel: "opus",
          defaultEffort: "medium",
          projectDefaultModel: "opus",
          projectDefaultEffort: "medium",
        },
      },
    });
  }
});

const planConflict = {
  path: "Notes/plan.md",
  kind: "committed",
  picked: null,
  mine: "- [ ] Review pull request #42\n- [ ] Thursday demo at 9\n",
  theirs: "- [ ] Review pull request #42\n- [ ] Buy coffee\n",
};

test("Settings: the vault sync state shows a conflict, its picks and the held-back files", async ({ page }) => {
  let conflictState: Record<string, unknown> = {};
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = (await response.json()) as { vaultSync: Record<string, unknown> };
    status.vaultSync = {
      ...status.vaultSync,
      status: "conflict",
      lastError: "Notes/plan.md has a conflict.",
      withheldFiles: [
        { path: "Notes/keys.md", reason: "secret" },
        { path: "Media/film.mov", reason: "too_large" },
      ],
    };
    conflictState = status.vaultSync;
    await route.fulfill({ response, json: status });
  });
  // The demo vault has no conflict, so the browser plays the conflict list as well.
  await page.route("**/api/vault/conflicts", (route) =>
    route.fulfill({
      json: { state: conflictState, conflicts: [planConflict] },
    }),
  );
  await logIn(page);
  await openSettings(page, "Vault and sync");
  const sync = page.getByRole("region", { name: "Vault sync" });
  await expect(sync).toContainText("Conflict: Notes/plan.md has a conflict.");
  const card = sync.getByRole("region", { name: "Conflict: Notes/plan.md" });
  await expect(card).toContainText("plan.md changed here and on the remote");
  await expect(card.locator(".diff .a")).toHaveText(["- [ ] Thursday demo at 9", "- [ ] Buy coffee"]);
  await expect(sync.getByRole("group", { name: "Notes/plan.md" })).toBeVisible();
  await expect(sync.getByRole("button", { name: "Keep mine: Notes/plan.md" })).toBeVisible();
  await expect(sync.getByRole("button", { name: "Keep theirs: Notes/plan.md" })).toBeVisible();
  await expect(sync.getByRole("button", { name: "Keep both: Notes/plan.md" })).toBeVisible();
  await expect(sync).toContainText("Notes/keys.md (looks like a secret)");
  await expect(sync).toContainText("Media/film.mov (larger than 50 MB)");
});

test("Settings: a vault sync error is red, and a conflict that waits for the person is amber (issue #208)", async ({
  page,
}) => {
  let status: "error" | "conflict" = "error";
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { vaultSync: Record<string, unknown> };
    body.vaultSync = { ...body.vaultSync, status, lastError: "The push failed." };
    await route.fulfill({ response, json: body });
  });
  await page.route("**/api/vault/conflicts", (route) => route.fulfill({ json: { state: null, conflicts: [] } }));
  await logIn(page);
  await openSettings(page, "Vault and sync");
  const pill = page.getByRole("region", { name: "Vault sync" }).locator(".pill");
  await expect(pill).toHaveText("Error");
  expect(await style(pill, "backgroundColor")).toBe(await tokenColour(page, "--bad-bg"));
  status = "conflict";
  await page.reload();
  await expect(pill).toHaveText("Conflict");
  expect(await style(pill, "backgroundColor")).toBe(await tokenColour(page, "--warn-bg"));
});

test("Settings: with the automatic sync off, the sync card says so, and that Sync now sends the notes (#215)", async ({
  page,
}) => {
  let autoSync = false;
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...body, vaultAutoSync: autoSync } });
  });
  await logIn(page);
  await openSettings(page, "Vault and sync");
  const sync = page.getByRole("region", { name: "Vault sync" });
  await expect(sync).toContainText("Automatic sync is off. Press Sync now to send your notes.");
  autoSync = true;
  await page.reload();
  await expect(sync.locator(".pill")).toBeVisible();
  await expect(sync).not.toContainText("Automatic sync is off");
});

test("Settings: the theme applies at once and stays in this browser, and no density choice shows (#1316)", async ({
  page,
}) => {
  await logIn(page);
  await openSettings(page, "Personalize");
  await page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Dark" }).click();
  await expect(page.getByRole("group", { name: "Density" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "System" })).toHaveAttribute("aria-pressed", "false");
  // One pill slides to the choice, so the options read as one control with one choice (#1314).
  await expectPillOn(page.getByRole("group", { name: "Theme" }), "Dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("Settings: on a narrow phone, the tab bar fits and buttons keep their shape (#413)", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  await page.setViewportSize({ width: 360, height: 812 });
  await logIn(page);
  await openSettings(page, "Personalize");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const tabBar = await page.getByRole("navigation", { name: "Main" }).boundingBox();
  expect(tabBar).not.toBeNull();
  expect((tabBar?.x ?? 0) + (tabBar?.width ?? 0)).toBeLessThanOrEqual(360);
  // A phone button is 36 px tall at least, so a short label with narrow sides becomes a circle, not a pill.
  const edit = await page
    .getByRole("region", { name: "Eva's rules" })
    .getByRole("button", { name: "Edit", exact: true })
    .boundingBox();
  expect(edit).not.toBeNull();
  expect(edit?.width ?? 0).toBeGreaterThan(edit?.height ?? 0);
});

test("Settings: the phone buttons are short, but keep a finger's target (#1316)", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  await logIn(page);
  await openSettings(page, "Personalize");
  const heights = (): Promise<number[]> =>
    page
      .locator("main button:visible")
      .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
  const restart = await page.getByRole("button", { name: "Restart Eva" }).boundingBox();
  expect(restart?.height ?? 0).toBeLessThan(44);
  expect(Math.min(...(await heights()))).toBeGreaterThanOrEqual(36);
});

test("Settings: a seed colour changes the whole palette and stays in this browser", async ({ page }) => {
  await logIn(page);
  const accent = (): Promise<string> =>
    page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent"));
  const before = await accent();
  await openSettings(page, "Personalize");
  const colours = page.getByRole("group", { name: "Colour" });
  await expect(colours.getByRole("button")).toHaveCount(15);
  await expect(colours.getByRole("button", { name: "EVE blue" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Selected: EVE blue")).toBeVisible();
  await colours.getByRole("button", { name: "Violet" }).click();
  await expect(colours.getByRole("button", { name: "Violet" })).toHaveAttribute("aria-pressed", "true");
  await expect(colours.getByRole("button", { name: "EVE blue" })).toHaveAttribute("aria-pressed", "false");
  expect(await accent()).not.toBe(before);
  // The free colour is the last swatch of the row, so it sits inside the same group.
  await colours.getByLabel("Any colour").fill("#123abc");
  await expect(page.getByText("Selected: #123ABC")).toBeVisible();
  await expect(colours.getByRole("button", { name: "Violet" })).toHaveAttribute("aria-pressed", "false");
  // The address keeps the page, so the reload opens Personalize again.
  await page.reload();
  await expect(page.getByLabel("Any colour")).toHaveValue("#123abc");
});

test("Settings: the eyes beside a Project chat's answers take their own colour", async ({ page }) => {
  test.skip(test.info().project.name === "phone", "A phone hides the visor beside each answer.");
  const besideAnswer = (text: string): Locator =>
    page.locator(".msg", { has: page.locator(".message.answer", { hasText: text }) }).locator(".mk");
  const assistantTitle = `Assistant eyes (${test.info().project.name})`;
  const projectTitle = `Project eyes (${test.info().project.name})`;
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill(assistantTitle);
  await composer.press("Control+Enter");
  await expect(besideAnswer(assistantTitle)).toBeVisible();
  await expect(besideAnswer(assistantTitle)).not.toHaveClass(/project-eyes/);

  await openSettings(page, "Personalize");
  const eyes = page.getByRole("group", { name: "Project eyes" });
  await expect(eyes.getByRole("button", { name: "Violet" })).toHaveAttribute("aria-pressed", "true");
  await eyes.getByRole("button", { name: "Teal" }).click();
  await expect(eyes.getByRole("button", { name: "Teal" })).toHaveAttribute("aria-pressed", "true");
  // The seed stays EVE blue: only the eyes of a Project chat change.
  const seeds = page.getByRole("group", { name: "Colour" });
  await expect(seeds.getByRole("button", { name: "EVE blue" })).toHaveAttribute("aria-pressed", "true");

  await openExampleApp(page);
  await newProjectChat(page);
  await composer.fill(projectTitle);
  await composer.press("Control+Enter");
  await answerInNewClone(page, projectTitle);
  const visor = besideAnswer(projectTitle);
  await expect(visor).toHaveClass(/project-eyes/);
  // The colour can apply a moment after the class, so the check reads both values again until they agree.
  await expect
    .poll(async () => {
      const eye = await visor.evaluate((element) => getComputedStyle(element).getPropertyValue("--eye"));
      const hue = await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--project-eye-h").trim(),
      );
      return hue !== "" && eye.includes(hue);
    })
    .toBe(true);
});

test("the page brings its own fonts, so it needs no other server", async ({ page, baseURL }) => {
  await page.route("**/*", (route) =>
    route
      .request()
      .url()
      .startsWith(baseURL ?? "")
      ? route.continue()
      : route.abort(),
  );
  await page.goto("/");
  // `document.fonts.check` is also true when no face matches, so the test reads each face's status.
  const loaded = await page.evaluate(async () => {
    await Promise.all(
      ["500 14px Quicksand", "400 14px 'IBM Plex Mono'", "500 14px 'IBM Plex Mono'"].map((font) =>
        document.fonts.load(font),
      ),
    );
    return [...document.fonts]
      .filter((face) => face.status === "loaded")
      .map((face) => `${face.family.replaceAll('"', "")} ${face.weight}`);
  });
  expect(loaded).toEqual(expect.arrayContaining(["Quicksand 300 700", "IBM Plex Mono 400", "IBM Plex Mono 500"]));
  await expect(page.locator("html")).toHaveCSS("font-family", /^Quicksand/);
});

/**
 * The demo server has no Tailscale, so the browser plays the server's side of the device login.
 * Returns the number of requests that the page made.
 */
async function routeDeviceLogin(
  page: Page,
  request: { id: string; code: string; approvers: string[]; state?: "pending" | "denied" | "expired" },
): Promise<() => number> {
  let asked = 0;
  await page.route("**/api/login/device", (route) => {
    asked += 1;
    return route.fulfill({
      status: 201,
      json: {
        id: request.id,
        code: request.code,
        account: "owner@example.com",
        expiresAt: "2099-01-01T00:00:00.000Z",
        approvers: request.approvers,
      },
    });
  });
  if (request.state !== undefined) {
    const state = request.state;
    await page.route(`**/api/login/device/${request.id}`, (route) => route.fulfill({ json: { state } }));
  }
  return () => asked;
}

test("device login: a browser shows its code and how to allow it, then opens", async ({ page, context, baseURL }) => {
  let polls = 0;
  await routeDeviceLogin(page, { id: "request-1", code: "K7QX", approvers: ["Telegram", "terminal", "Eva page"] });
  await page.route("**/api/login/device/request-1", async (route) => {
    polls += 1;
    if (polls < 2) {
      await route.fulfill({ json: { state: "pending" } });
      return;
    }
    // The real server sets the device cookie here; the demo login cookie stands in for it.
    await context.addCookies([{ name: "eva_token", value: token, url: baseURL ?? "" }]);
    await route.fulfill({ json: { state: "allowed" } });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Confirm this device" })).toBeVisible();
  await expect(page.getByText("K7QX", { exact: true })).toBeVisible();
  await expect(page.getByText("eva devices allow K7QX")).toBeVisible();
  await expect(page.getByText("Or tap Allow in your Telegram chat")).toBeVisible();
  await expect(page.getByText("Or tap Allow on an Eva page")).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Waiting. This page opens by itself.");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("login link: the link of `eva open` logs in this browser once, and leaves the address (#407)", async ({
  page,
  request,
}) => {
  const created = await request.post("/api/devices/link", { headers: { authorization: `Bearer ${token}` }, data: {} });
  expect(created.status()).toBe(201);
  const { secret } = (await created.json()) as { secret: string };
  await page.goto(`/#login=${secret}/settings/setup`);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#/settings/setup");
  // A used link logs in nobody: a new browser gets the login page, which says why.
  await page.context().clearCookies();
  // A new tab, as `eva open` opens: in the same tab, a new fragment loads no new page.
  const fresh = await page.context().newPage();
  await routeDeviceLogin(fresh, { id: "request-link", code: "L1NK", approvers: ["terminal"], state: "pending" });
  await fresh.goto(`/#login=${secret}`);
  await expect(fresh.getByText("This login link was used, or it expired.")).toBeVisible();
  expect(fresh.url()).not.toContain(secret);
  // The link allowed a real device. Later tests expect the demo to have none.
  await request.delete("/api/devices", { headers: { authorization: `Bearer ${token}` } });
});

test("device login: the page lists only the ways that can allow the code", async ({ page }) => {
  await routeDeviceLogin(page, { id: "request-3", code: "T4NB", approvers: ["terminal"], state: "pending" });
  await page.goto("/");
  await expect(page.getByText("eva devices allow T4NB")).toBeVisible();
  await expect(page.getByText(/Telegram/)).toHaveCount(0);
  await expect(page.getByText(/another device/)).toHaveCount(0);
});

test("device login: Copy code puts the code on the clipboard", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await routeDeviceLogin(page, { id: "request-4", code: "H8RW", approvers: ["Telegram"], state: "pending" });
  await page.goto("/");
  await page.getByRole("button", { name: "Copy code" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("H8RW");
});

test("device login: the token form opens from a quiet link, and the code comes back", async ({ page }) => {
  const asked = await routeDeviceLogin(page, {
    id: "request-5",
    code: "W2KD",
    approvers: ["terminal"],
    state: "pending",
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Log in with the token instead" }).click();
  await expect(page.getByLabel(/Token/)).toBeVisible();
  await page.getByRole("button", { name: "Use the code instead" }).click();
  await expect(page.getByText("eva devices allow W2KD")).toBeVisible();
  // The page goes back to the same request, so the code that the person may have typed stays valid.
  expect(asked()).toBe(1);
});

test("device login: the page still opens by itself while the token form shows", async ({ page, context, baseURL }) => {
  let allowed = false;
  await routeDeviceLogin(page, { id: "request-7", code: "F6GJ", approvers: ["Telegram"] });
  await page.route("**/api/login/device/request-7", async (route) => {
    if (!allowed) {
      await route.fulfill({ json: { state: "pending" } });
      return;
    }
    await context.addCookies([{ name: "eva_token", value: token, url: baseURL ?? "" }]);
    await route.fulfill({ json: { state: "allowed" } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Log in with the token instead" }).click();
  await expect(page.getByLabel(/Token/)).toBeVisible();
  allowed = true;
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("device login: with no approver, the page says why and asks for the token", async ({ page }) => {
  await page.route("**/api/login/device", (route) =>
    route.fulfill({ status: 409, json: { error: "Nothing on this machine can confirm a new device." } }),
  );
  await page.goto("/");
  await expect(page.getByRole("status")).toHaveText("Nothing on this machine can confirm a new device.");
  await expect(page.getByLabel(/Token/)).toBeVisible();
});

test("device login: a denied request looks sad, and offers to ask again", async ({ page }) => {
  await routeDeviceLogin(page, { id: "request-2", code: "M3PT", approvers: ["terminal"], state: "denied" });
  await page.goto("/");
  await expect(page.getByRole("status")).toHaveText("The request was denied.");
  await expect(page.locator(".mk")).toHaveClass(/e-sad/);
  await expect(page.getByRole("button", { name: "Ask again" })).toBeVisible();
});

test("device login: an expired request looks skeptical, and Ask again asks for a new code", async ({ page }) => {
  const asked = await routeDeviceLogin(page, {
    id: "request-6",
    code: "P9LC",
    approvers: ["terminal"],
    state: "expired",
  });
  await page.goto("/");
  await expect(page.getByRole("status")).toHaveText("The request expired. Ask again, or log in with the token.");
  await expect(page.locator(".mk")).toHaveClass(/e-skeptic/);
  await page.getByRole("button", { name: "Ask again" }).click();
  await expect.poll(asked).toBe(2);
});

test("Settings: the progress list leads to each step's page, which keeps the last Test result", async ({ page }) => {
  await logIn(page);
  // The demo has no allowed device yet, so at least that step is left.
  const nav = page.getByRole("navigation", { name: "Main" });
  if (test.info().project.name === "desktop")
    await expect(nav.getByRole("button", { name: /^Settings/ })).toContainText("to set up");
  // On a phone, Settings has no tab: the visor's dot says that something waits (#566).
  else await expect(nav.getByRole("button", { name: /Something new waits/ })).toBeVisible();
  await openSettings(page);
  await expect(page.getByRole("region", { name: "Setup" })).toContainText("Finish setting up Eva");
  await openSettings(page, "Setup");
  const list = page.getByRole("region", { name: "Progress list" });
  await expect(list).toContainText("Your devices");
  await list.getByRole("button", { name: /Step \d+ Your devices/ }).click();
  await expect(page.getByRole("region", { name: "Allow a new device" })).toContainText("eva devices allow");
  await page.getByRole("button", { name: /Step \d+: Your vault/ }).click();
  await page.getByRole("button", { name: "Test Your vault" }).click();
  await expect(page.getByRole("region", { name: "Your vault" })).toContainText("Last test:");
  // Back goes up one level, to the list, which shows the result too.
  await page.goBack();
  await page.goBack();
  await expect(page.getByRole("region", { name: "Progress list" })).toContainText("Last test:");
});

test("Settings: search finds a setting and opens its page", async ({ page }) => {
  await logIn(page);
  await openSettings(page);
  await page.getByLabel("Search settings").fill("dark theme");
  const results = page.getByRole("list", { name: "Search results" });
  await expect(results.getByRole("button")).toHaveCount(1);
  await results.getByRole("button", { name: /Appearance/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Personalize");
  await expect(page.getByLabel("Theme")).toBeVisible();
  // A result for the page that is open fires no address change, but still closes the search.
  await page.getByLabel("Search settings").fill("dark theme");
  await results.getByRole("button", { name: /Appearance/ }).click();
  await expect(results).toHaveCount(0);
  await expect(page.getByLabel("Theme")).toBeVisible();
  await page.getByLabel("Search settings").fill("banana");
  await expect(page.getByText("No setting matches “banana”.")).toBeVisible();
});

test("Settings: each page lists its cards, and an entry opens its card (issue 820)", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "Personalize");
  // One list shows: in the side list on a computer, at the top of the page on a phone.
  const index = page.getByRole("list", { name: "On this page" });
  await expect(index).toHaveCount(1);
  await expect(index.getByRole("button", { name: "Appearance" })).toHaveAttribute("aria-current", "location");
  await index.getByRole("button", { name: "Sounds and vibration" }).click();
  await expect(page).toHaveURL(/#\/settings\/personalize\/sounds$/);
  await expect(page.getByRole("region", { name: "Sounds and vibration" })).toBeInViewport();
  await expect(index.getByRole("button", { name: "Sounds and vibration" })).toHaveAttribute("aria-current", "location");
  // A page of its own, such as a setup step, has no list.
  await page.goto("/#/settings/setup/engine");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Setup");
  await expect(page.getByRole("list", { name: "On this page" })).toHaveCount(0);
});

test("Settings: a link to a card that loads its own data scrolls to it once it shows (issue 1002)", async ({
  page,
}) => {
  await logIn(page);
  // Chat names shows only after its rules load, after the first scroll of the page.
  await page.goto("/#/settings/personalize/chat-names");
  const card = page.getByRole("region", { name: "Chat names" });
  await expect(card).toHaveClass(/\bflash\b/);
  await expect(card).toBeInViewport();
});

test("Settings: a search result stays at its card while a card above it loads (issue 720)", async ({ page }) => {
  await logIn(page);
  // Eva's rules fill their card after the page opens, above the message box menu.
  let releaseRules = (): void => undefined;
  const rulesWait = new Promise<void>((resolve) => (releaseRules = resolve));
  await page.route("**/api/assistant-rules", async (route) => {
    const response = await route.fetch();
    await rulesWait;
    await route.fulfill({ response });
  });
  await openSettings(page);
  await page.getByLabel("Search settings").fill("message box menu");
  await page
    .getByRole("list", { name: "Search results" })
    .getByRole("button", { name: /Message box menu/ })
    .click();
  /** The distance from the top of the scroll box to the top of the card. */
  const cardOffset = (): Promise<number> =>
    page.evaluate(() => {
      const box = document.querySelector(".settings-content");
      const card = document.getElementById("setting-composer-menu");
      if (box === null || card === null) return Number.NaN;
      return card.getBoundingClientRect().top - box.getBoundingClientRect().top;
    });
  await expect.poll(cardOffset).toBeLessThan(60);
  releaseRules();
  await expect(page.getByRole("region", { name: "Eva's rules" })).not.toContainText("Reading your rules");
  await expect.poll(cardOffset).toBeLessThan(60);
  // The person's own scroll wins over the hold.
  await page.locator(".settings-content").hover();
  await page.mouse.wheel(0, -400);
  await expect.poll(cardOffset).toBeGreaterThan(300);
  // A save reloads the settings. The view stays where the person left it, and does not go back to the card.
  const save = page.locator(".save-bar").getByRole("button", { name: "Save", exact: true });
  await save.scrollIntoViewIfNeeded();
  const left = await cardOffset();
  const reload = page.waitForResponse(
    (response) => response.request().method() === "GET" && new URL(response.url()).pathname === "/api/settings",
  );
  await save.click();
  await reload;
  await page.waitForTimeout(300);
  expect(Math.abs((await cardOffset()) - left)).toBeLessThan(2);
});

test("Settings: the guide shows the docs, and the search opens a doc at its heading (issue 708)", async ({ page }) => {
  // The test reads the real docs: it needs the headings "Chats" and "Vault conflicts" in reference.md,
  // "More than one Eva on a computer" in setup.md, and the link to it in reference.md.
  await logIn(page);
  await openSettings(page, "Guide");
  await page.getByRole("list", { name: "Parts of Eva reference" }).getByRole("link", { name: "Chats" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Eva reference");
  await expect(page.getByRole("heading", { name: "Chats", level: 2 })).toBeInViewport();
  // A link between the docs stays in the app.
  await page.getByRole("link", { name: "More than one Eva on a computer" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Install Eva, step by step");
  await expect(page.getByRole("heading", { name: "More than one Eva on a computer" })).toBeInViewport();
  await page.getByLabel("Search settings").fill("vault conflicts");
  const results = page.getByRole("list", { name: "Guide results" });
  await results.getByRole("button", { name: /^Vault conflicts/ }).click();
  await expect(page).toHaveURL(/#\/settings\/guide\/reference\/vault-conflicts$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Eva reference");
  await expect(page.getByRole("heading", { name: "Vault conflicts", level: 3 })).toBeInViewport();
  await expect(page.getByRole("heading", { name: "Vault conflicts", level: 3 })).toBeFocused();
  // A link to the heading that the address already names still scrolls to it.
  await page.locator(".settings-content").evaluate((box) => box.scrollTo({ top: 0 }));
  await page.locator(".guide-body").getByRole("link", { name: "Vault conflicts" }).click();
  await expect(page.getByRole("heading", { name: "Vault conflicts", level: 3 })).toBeInViewport();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Install Eva, step by step");
});

test('Settings: a "?" opens the guide at the part that explains the card, and Back returns (issue 709)', async ({
  page,
}) => {
  await logIn(page);
  await openSettings(page, "Vault and sync");
  await page.getByRole("link", { name: /^Help on .+: Vault sync$/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Eva reference");
  await expect(page.getByRole("heading", { name: "Vault sync", level: 2 })).toBeInViewport();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Vault and sync");
  // A setup step has its own "?".
  await page.goto("/#/settings/setup/telegram");
  await page.getByRole("link", { name: /^Help on .+: Connect Telegram \(optional\)$/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Install Eva, step by step");
  await expect(page.getByRole("heading", { name: "Connect Telegram (optional)", level: 2 })).toBeInViewport();
});

test('Notifications: the "?" opens the guide at its heading, though Settings still loads (#1326)', async ({ page }) => {
  await logIn(page);
  await page.goto("/#/notifications");
  // Slow settings make the race sure: the doc shows only after they load.
  await page.route("**/api/settings", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.getByRole("link", { name: /^Help: Problems and alerts$/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Eva reference");
  await expect(page.getByRole("heading", { name: "Problems and alerts", level: 2 })).toBeInViewport();
});

test("Settings: Development links to a GitHub report and opens the design reference", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "Development");
  const report = page.getByRole("link", { name: "Report a bug" });
  await expect(report).toHaveAttribute("href", /^https:\/\/github\.com\/guplem\/eva\/issues\/new\?/);
  // The status loads after the settings, so the version reaches the link a moment later.
  await expect
    .poll(async () => new URL((await report.getAttribute("href")) ?? "").searchParams.get("body"))
    .toMatch(/Eva version: \d/);
  await page.getByRole("button", { name: "Open the design reference" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Design reference");
  await expect(page.getByRole("region", { name: "Colours" })).toContainText("--accent");
  await expect(page.getByRole("region", { name: "Components" })).toContainText(".pill");
  await expect(page.getByRole("list", { name: "Layers" })).toContainText("src/core");
  // Only the panel scrolls. A hidden label deep in the panel must not make the whole page taller.
  expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBe(0);
  // The theme switch on the page changes the colours of every sample.
  await page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Development");
});

test("only the This one pill of a device glows: the In use dot of a project has no glow (#1281)", async ({ page }) => {
  const dotGlow = (pill: Locator): Promise<string> =>
    pill.evaluate((element) => getComputedStyle(element, "::before").boxShadow);
  await logIn(page);
  await openProjects(page);
  const inUse = page.locator(".pill.dot.live", { hasText: "In use" }).first();
  await expect(inUse).toBeVisible();
  expect(await dotGlow(inUse)).toBe("none");
  await openSettings(page, "Development");
  await page.getByRole("button", { name: "Open the design reference" }).click();
  expect(await dotGlow(page.locator(".pill.dot.live", { hasText: "In use" }))).toBe("none");
  await page.goto("/#/settings/devices");
  const thisOne = page.locator(".pill.live", { hasText: "This one" });
  await expect(thisOne).toBeVisible();
  expect(await dotGlow(thisOne)).not.toBe("none");
});

test("Settings: a token saved on a step's page shows at once in that step", async ({ page }) => {
  await logIn(page);
  await page.request.delete("/api/secrets/githubToken");
  await openSettings(page, "Setup");
  await page
    .getByRole("region", { name: "Progress list" })
    .getByRole("button", { name: /GitHub/ })
    .click();
  const header = page.getByRole("region", { name: "GitHub", exact: true }).first();
  await expect(header).not.toContainText("The token is saved.");
  await page.getByLabel("GitHub token", { exact: true }).fill("ghp_e2e-progress-token");
  await page.getByRole("button", { name: "Save the GitHub token" }).click();
  await expect(header).toContainText("The token is saved.");
  await expect(page.getByText("Eva uses the changes after a restart.")).toBeVisible();
  await page.request.delete("/api/secrets/githubToken");
});

test("Schedules page: open it from the main navigation, add a schedule, see its next run, and remove it", async ({
  page,
}, testInfo) => {
  const id = `walk-${testInfo.project.name.replace(/\W+/g, "-").toLowerCase()}`;
  await logIn(page);
  await openSchedules(page);
  await expect(page.getByRole("navigation", { name: "Schedules" }).getByRole("heading")).toHaveText("Schedules");
  if (test.info().project.name !== "phone") {
    await expect(page.getByRole("button", { name: "Schedules", exact: true })).toHaveAttribute("aria-current", "page");
  }
  // No sidebar shows here, so the list button would do nothing.
  await expect(page.getByRole("button", { name: "Show the list" })).toBeHidden();
  // The form opens in a dialog, so it does not fill the page.
  await expect(page.getByLabel("Time (HH:MM)")).toHaveCount(0);
  await page.getByRole("button", { name: "Add schedule" }).click();
  const form = page.getByRole("dialog", { name: "Add schedule" });
  await form.getByLabel(/^Id/).fill(id);
  await form.getByLabel("Name").fill(`Walk ${id}`);
  await form.getByLabel("Time (HH:MM)").fill("7:30");
  await form.getByRole("button", { name: "Fri" }).click();
  await form.getByLabel("Fixed text").fill("Go for a walk.");
  await form.getByRole("button", { name: "Save schedule" }).click();
  await expect(form.getByRole("status")).toContainText("no valid time");
  await form.getByLabel("Time (HH:MM)").fill("07:30");
  await form.getByRole("button", { name: "Save schedule" }).click();
  await expect(form).toHaveCount(0);
  // The new schedule opens its own page, as a new project does.
  await expect(page).toHaveURL(new RegExp(`#/schedules/${id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Walk ${id}`);
  const facts = page.getByRole("region", { name: "When it runs" });
  await expect(facts).toContainText("Fridays at 07:30");
  await expect(page.getByRole("region", { name: "Past runs" })).toContainText("No run yet.");
  const header = page.locator(".main-header");
  await expect(header.locator(".status-pill")).toHaveText("Not run yet");
  // The switch in the header turns the schedule off and on.
  const toggle = header.getByRole("switch", { name: `Run Walk ${id}` });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(header.locator(".status-pill")).toHaveText("Off");
  await expect(facts).toContainText("None while it is off");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  // Back shows the list. Each card says when its schedule repeats, its next run and its last result.
  await page.getByRole("button", { name: "Back to the schedules" }).click();
  await expect(page).toHaveURL(/#\/schedules$/);
  const row = page.getByRole("listitem", { name: `Walk ${id}` });
  await expect(row).toContainText("Fridays at 07:30 · next");
  await expect(row).toContainText("Not run yet");
  await row.getByRole("button").click();
  // Remove asks in the page first.
  await page.getByRole("button", { name: `Remove Walk ${id}` }).click();
  await page.getByRole("button", { name: "Keep" }).click();
  await page.getByRole("button", { name: `Remove Walk ${id}` }).click();
  await page
    .getByRole("group", { name: `Remove Walk ${id}?` })
    .getByRole("button", { name: "Remove" })
    .click();
  await expect(page).toHaveURL(/#\/schedules$/);
  await expect(row).toHaveCount(0);
});

test("Schedules page: a past run opens its chat", async ({ page }, testInfo) => {
  // A one-off runs at its minute, so the test waits up to a minute for the run.
  test.setTimeout(120_000);
  const id = `plan-${testInfo.project.name.replace(/\W+/g, "-").toLowerCase()}`;
  await logIn(page);
  // A one-off a minute ahead runs at the next check of the demo, with a prompt, so it has a chat.
  const listed = (await (await page.request.get("/api/schedules")).json()) as { now: string };
  const soon = new Date(Date.parse(`${listed.now}:00Z`) + 60_000).toISOString().slice(0, 16);
  const created = await page.request.post("/api/schedules", {
    data: { id, name: `Plan ${id}`, from: soon, prompt: "Plan my day." },
  });
  expect(created.status()).toBe(201);
  await page.goto(`/#/schedules/${id}`);
  const runs = page.getByRole("region", { name: "Past runs" });
  await expect(runs.getByRole("button", { name: /^Open the chat of/ })).toBeVisible({ timeout: 90_000 });
  await runs.getByRole("button", { name: /^Open the chat of/ }).click();
  await expect(page).toHaveURL(/#\/chats\//);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Plan ${id}`);
  await page.request.delete(`/api/schedules/${id}`);
});

test("Schedules page: add a schedule that repeats every few days, one with a last day (#687), and one that runs once (#822)", async ({
  page,
}, testInfo) => {
  const id = `water-${testInfo.project.name.replace(/\W+/g, "-").toLowerCase()}`;
  await logIn(page);
  await openSchedules(page);
  await page.getByRole("button", { name: "Add schedule" }).click();
  const form = page.getByRole("dialog", { name: "Add schedule" });
  await form.getByLabel(/^Id/).fill(id);
  await form.getByLabel("Name").fill(`Water ${id}`);
  await form.getByRole("button", { name: "At an interval" }).click();
  await expect(form.getByLabel("Time (HH:MM)")).toHaveCount(0);
  await form.getByLabel("Every").fill("3");
  await form.getByLabel("Unit").selectOption("d");
  await form.getByLabel("First run").fill("2030-01-02T07:30");
  await form.getByLabel("Fixed text").fill("Water the plants.");
  await form.getByRole("button", { name: "Save schedule" }).click();
  await expect(form).toHaveCount(0);
  // The new schedule opens its page. A phone hides the list there.
  const facts = page.getByRole("region", { name: "When it runs" });
  await expect(facts).toContainText("Every 3 days at 07:30");
  await expect(facts).toContainText("2 Jan 07:30");
  await page.request.delete(`/api/schedules/${id}`);

  // A last day (#687).
  const watchId = `watch-${testInfo.project.name.replace(/\W+/g, "-").toLowerCase()}`;
  await openSchedules(page);
  await page.getByRole("button", { name: "Add schedule" }).click();
  await form.getByLabel(/^Id/).fill(watchId);
  await form.getByLabel("Name").fill(`Watch ${watchId}`);
  await form.getByLabel("Time (HH:MM)").fill("08:00");
  await form.getByLabel(/^Last day/).fill("2030-01-31");
  await form.getByLabel("Fixed text").fill("Look at the inbox.");
  await form.getByRole("button", { name: "Save schedule" }).click();
  await expect(form).toHaveCount(0);
  const listed = (await (await page.request.get("/api/schedules")).json()) as {
    schedules: { schedule: { id: string; until: string | null } }[];
  };
  expect(listed.schedules.find((view) => view.schedule.id === watchId)?.schedule.until).toBe("2030-01-31");
  await page.request.delete(`/api/schedules/${watchId}`);

  // A schedule that runs once (#822).
  const bankId = `bank-${testInfo.project.name.replace(/\W+/g, "-").toLowerCase()}`;
  await openSchedules(page);
  await page.getByRole("button", { name: "Add schedule" }).click();
  await form.getByLabel(/^Id/).fill(bankId);
  await form.getByLabel("Name").fill(`Bank ${bankId}`);
  await form.getByRole("button", { name: "Once" }).click();
  await expect(form.getByLabel("Every")).toHaveCount(0);
  await form.getByLabel("Date and time").fill("2030-01-02T07:30");
  await form.getByLabel("Fixed text").fill("Phone the bank.");
  await form.getByRole("button", { name: "Save schedule" }).click();
  await expect(form).toHaveCount(0);
  await expect(facts).toContainText("Once on 2 Jan at 07:30");
  await expect(facts).toContainText("2 Jan 07:30");
  await page.request.delete(`/api/schedules/${bankId}`);
});

test("Schedules page: edit a schedule on its own page, and keep the keys that the form does not show (#467)", async ({
  page,
}, testInfo) => {
  const id = `read-${testInfo.project.name.replace(/\W+/g, "-").toLowerCase()}`;
  const name = `Read ${id}`;
  await logIn(page);
  await page.request.post("/api/schedules", {
    data: {
      id,
      name,
      at: "21:00",
      days: ["mon"],
      text: "Read a chapter.\nThen sleep.",
      model: "sonnet",
      enabled: false,
    },
  });
  await openSchedules(page);
  const row = page.getByRole("listitem", { name });
  await row.getByRole("button").click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  // The edit has its own page, with room for a long prompt (#891).
  await expect(page).toHaveURL(new RegExp(`#/schedules/${id}/edit$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${name} · Edit`);
  const form = page.locator("form.schedule-edit");
  await expect(form.getByLabel(/^Id/)).toHaveValue(id);
  await expect(form.getByLabel(/^Id/)).not.toBeEditable();
  await expect(form.getByLabel("Time (HH:MM)")).toHaveValue("21:00");
  await expect(form.getByRole("button", { name: "Mon" })).toHaveAttribute("aria-pressed", "true");
  await expect(form.getByLabel("Fixed text")).toHaveValue("Read a chapter.\nThen sleep.");
  const prompt = await form.getByLabel("Prompt for Eva").boundingBox();
  expect(prompt?.height ?? 0).toBeGreaterThan(200);
  // Back with a change asks first.
  await form.getByLabel("Time (HH:MM)").fill("22:15");
  await page.getByRole("button", { name: `Back to ${name}` }).click();
  const question = page.getByRole("dialog", { name: "Unsaved changes" });
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(page).toHaveURL(new RegExp(`#/schedules/${id}/edit$`));
  await form.getByRole("button", { name: "Save schedule" }).click();
  // A save goes back to the page of the schedule.
  await expect(page).toHaveURL(new RegExp(`#/schedules/${id}$`));
  await expect(form).toHaveCount(0);
  await expect(page.getByRole("status")).toContainText(`${name} stays off`);
  const facts = page.getByRole("region", { name: "When it runs" });
  await expect(facts).toContainText("Mondays at 22:15");
  await expect(facts).toContainText("None while it is off");
  const listed = (await (await page.request.get("/api/schedules")).json()) as {
    schedules: { schedule: { id: string; text: string | null; model: string | null; enabled: boolean } }[];
  };
  const saved = listed.schedules.find((view) => view.schedule.id === id)?.schedule;
  expect(saved).toMatchObject({ text: "Read a chapter.\nThen sleep.", model: "sonnet", enabled: false });
  await page.request.delete(`/api/schedules/${id}`);
});

test("Schedules page: Save and leave on the edit page makes only the move that the person chose (#891)", async ({
  page,
}, testInfo) => {
  const id = `stretch-${testInfo.project.name.replace(/\W+/g, "-").toLowerCase()}`;
  const name = `Stretch ${id}`;
  await logIn(page);
  await page.request.post("/api/schedules", { data: { id, name, at: "08:00", text: "Stretch." } });
  await page.goto(`/#/schedules/${id}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const form = page.locator("form.schedule-edit");
  await form.getByLabel("Time (HH:MM)").fill("08:30");
  // The main navigation leaves for Projects. The save must not bring the person back.
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Projects" }).click();
  await page.getByRole("dialog", { name: "Unsaved changes" }).getByRole("button", { name: "Save and leave" }).click();
  await expect(page).toHaveURL(/#\/projects$/);
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/#\/projects$/);
  const listed = (await (await page.request.get("/api/schedules")).json()) as {
    schedules: { schedule: { id: string; at: string | null } }[];
  };
  expect(listed.schedules.find((view) => view.schedule.id === id)?.schedule.at).toBe("08:30");
  // The Back of the browser steps back once: to the page of the schedule, not past it.
  await page.goto(`/#/schedules/${id}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/schedules/${id}/edit$`));
  await form.getByLabel("Time (HH:MM)").fill("08:45");
  await page.goBack();
  await page.getByRole("dialog", { name: "Unsaved changes" }).getByRole("button", { name: "Save and leave" }).click();
  await expect(page).toHaveURL(new RegExp(`#/schedules/${id}$`));
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(new RegExp(`#/schedules/${id}$`));
  await expect(page.getByRole("region", { name: "When it runs" })).toContainText("08:45");
  await page.request.delete(`/api/schedules/${id}`);
});

test("the main navigation opens each destination at its own address, and the back button returns", async ({ page }) => {
  await logIn(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("button", { name: "Chats" })).toHaveAttribute("aria-current", "page");
  for (const [name, address] of [
    ["Projects", "#/projects"],
    ["Cases", "#/cases"],
    ["Chats", "#/chats"],
    // The visor opens the home page, a page of its own (#761, #1037).
    ["Eva: ", "#/home"],
  ] as const) {
    await nav.getByRole("button", { name }).click();
    await expect(nav.getByRole("button", { name })).toHaveAttribute("aria-current", "page");
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
    expect(new URL(page.url()).hash).toBe(address);
  }
  // The home page is not a page of Chats, so a tap on Chats leaves it for the chats. Back then returns to it.
  await nav.getByRole("button", { name: "Chats" }).click();
  await expect(nav.getByRole("button", { name: "Chats" })).toHaveAttribute("aria-current", "page");
  expect(new URL(page.url()).hash).toBe("#/chats");
  await page.goBack();
  await expect(nav.getByRole("button", { name: "Eva: " })).toHaveAttribute("aria-current", "page");
  expect(new URL(page.url()).hash).toBe("#/home");
  await page.goBack();
  await expect(nav.getByRole("button", { name: "Chats" })).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Cases" })).toBeVisible();
  // A reload keeps the destination.
  await page.reload();
  await expect(nav.getByRole("button", { name: "Cases" })).toHaveAttribute("aria-current", "page");
  // A link from Telegram or web push still opens the notification center, which has no button of its own.
  await page.goto("/#/notifications");
  await expect(page.getByRole("heading", { name: "Notifications", level: 1 })).toBeVisible();
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(0);
  // A Settings section address opens Settings. By default a phone has no Settings tab: the home page has a gear (#911).
  await page.goto("/#/settings/appearance");
  if (test.info().project.name === "desktop")
    await expect(nav.getByRole("button", { name: "Settings" })).toHaveAttribute("aria-current", "page");
  else await expect(nav.getByRole("button", { name: /^Settings/ })).toHaveCount(0);
});

test("the AI engines page lists what Eva may do, with the person's own rules apart (#445)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/settings/engines");
  const card = page.getByRole("region", { name: "What Eva may do" });
  await card.getByText("Claude Code, Auto mode").click();
  const assistant = card.getByRole("region", { name: "Assistant chats", exact: true });
  await expect(assistant).toContainText("Asks you first");
  await expect(assistant).toContainText("Push code: git push");
  await expect(card.getByRole("heading", { name: "Your own rules" })).toBeVisible();
  await expect(card.locator("code", { hasText: "Bash(npm test:*)" })).toBeVisible();
  await expect(card.locator("code", { hasText: "Read(./.env)" })).toBeVisible();
  await expect(card).toContainText("This file does not exist.");
});

test("the Chats badge counts the approvals that wait, and Settings sits at the foot of the rail", async ({ page }) => {
  await page.route("**/api/approvals", (route) =>
    route.fulfill({ json: [{ requestId: "r1", sessionId: "s1", toolName: "Bash", summary: "ls" }] }),
  );
  await logIn(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("button", { name: "Chats" })).toContainText("1 approval waits");
  if (test.info().project.name === "desktop") {
    // Settings stays the last destination of the rail. A phone shows no Settings tab unless the person chooses it (#911).
    await expect(nav.getByRole("button").last()).toHaveAccessibleName(/^Settings/);
    const rail = await nav.boundingBox();
    const settings = await nav.getByRole("button", { name: /^Settings/ }).boundingBox();
    const periods = await nav.getByRole("button", { name: "Periods" }).boundingBox();
    if (rail === null || settings === null || periods === null) throw new Error("The rail did not show.");
    // A gap splits Settings from the other destinations, and the rail ends with it.
    expect(settings.y - (periods.y + periods.height)).toBeGreaterThan(periods.height);
    expect(rail.y + rail.height - (settings.y + settings.height)).toBeLessThan(40);
  }
});

test("the rail shows the nine destinations, with Settings at its foot (#911)", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "The rail is for a computer.");
  await logIn(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.locator(".nav-button .nav-label")).toHaveText([
    "Chats",
    "Files",
    "Projects",
    "Cases",
    "Schedules",
    "People",
    "Inventory",
    "Pets",
    "Periods",
    "Settings",
  ]);
  await expect(nav.getByRole("button").first()).toHaveAccessibleName(/^Eva: /);
  await expect(nav.getByRole("button").last()).toHaveAccessibleName(/^Settings/);
  // Each button keeps the centre of the rail: no scrollbar pushes it aside.
  const centres = await nav
    .locator(".nav-button, .main-nav-visor")
    .evaluateAll((buttons) =>
      buttons.map((button) => Math.round(button.getBoundingClientRect().x * 2 + button.getBoundingClientRect().width)),
    );
  expect(new Set(centres).size).toBe(1);
});

test("in a window 500 px high, Settings stays in view while the other entries scroll (#911)", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "The rail is for a computer.");
  await page.setViewportSize({ width: 1280, height: 500 });
  await logIn(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  const settings = nav.getByRole("button", { name: /^Settings/ });
  const box = await settings.boundingBox();
  expect((box?.y ?? Infinity) + (box?.height ?? 0)).toBeLessThanOrEqual(500);
  const scrolls = await nav.locator(".main-nav-scroll").evaluate((part) => part.scrollHeight > part.clientHeight);
  expect(scrolls).toBe(true);
  // The demo has setup steps left, so the badge shows, and it stays in view with its entry.
  await expect(settings).toHaveAccessibleName(/^Settings \d+ to set up$/);
  const badge = await settings.locator(".nav-badge").boundingBox();
  expect(badge).not.toBeNull();
  expect((badge?.y ?? Infinity) + (badge?.height ?? 0)).toBeLessThanOrEqual(500);
  expect(badge?.y ?? -1).toBeGreaterThanOrEqual(0);
  await settings.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
  await expect(settings).toHaveAttribute("aria-current", "page");
});

test("Settings turns a rail entry off at once, and this browser keeps the choice (#911)", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "The phone list has its own test.");
  await logIn(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  await page.goto("/#/settings/personalize/navigation");
  const card = page.getByRole("region", { name: "Navigation", exact: true });
  const computer = card.getByRole("group", { name: "On a computer" });
  const cases = computer.getByRole("switch", { name: "Cases" });
  await expect(cases).toHaveAttribute("aria-checked", "true");
  await cases.click();
  await expect(cases).toHaveAttribute("aria-checked", "false");
  await expect(nav.getByRole("button", { name: "Cases" })).toHaveCount(0);
  await page.reload();
  await expect(nav.getByRole("button", { name: "People" })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Cases" })).toHaveCount(0);
  await expect(cases).toHaveAttribute("aria-checked", "false");
  // Settings is fixed on a computer: a press only says why.
  const fixed = computer.getByRole("switch", { name: "Settings" });
  await expect(fixed).toHaveAttribute("aria-disabled", "true");
  // Playwright waits for a control with aria-disabled to turn on, so the press must force it.
  await fixed.click({ force: true });
  await expect(computer.getByRole("status")).toContainText("always shows Settings");
  await expect(fixed).toHaveAttribute("aria-checked", "true");
  await expect(nav.getByRole("button", { name: /^Settings/ })).toBeVisible();
  // The link of an entry opens its page.
  await computer.getByRole("link", { name: "Open Schedules" }).click();
  await expect(nav.getByRole("button", { name: "Schedules" })).toHaveAttribute("aria-current", "page");
});

test("the nav visor names the approval that waits, and a tap opens the home page with a face that ends", async ({
  page,
}) => {
  // The tooltip shows on hover, which a phone does not have.
  test.skip(test.info().project.name !== "desktop", "Only a computer shows the tooltip.");
  await page.route("**/api/approvals", (route) =>
    route.fulfill({ json: [{ requestId: "r1", sessionId: "s1", toolName: "Bash", summary: "ls" }] }),
  );
  await logIn(page);
  const visorButton = page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "1 approval waits for you" });
  const visor = visorButton.locator(".mk");
  await expect(visor).toHaveClass(/e-firm/);
  await visorButton.hover();
  await expect(page.getByRole("tooltip")).toHaveText("1 approval waits for you");
  await visorButton.click();
  await expect(page).toHaveURL(/#\/home$/);
  await expect(visorButton).toHaveAttribute("aria-current", "page");
  // The tap also plays a playful face for a moment, then the face of the main state comes back.
  await expect(visor).not.toHaveClass(/e-firm/);
  await expect(visor).toHaveClass(/e-firm/, { timeout: 5000 });
});

test("the home greeting shows the face of the nav visor and says its state (#1178)", async ({ page }) => {
  await page.clock.setFixedTime(ordinaryDay);
  await showNoWidgets(page);
  await page.route("**/api/approvals", (route) =>
    route.fulfill({ json: [{ requestId: "r1", sessionId: "s1", toolName: "Bash", summary: "ls" }] }),
  );
  await logIn(page);
  await page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor").click();
  await expect(page).toHaveURL(/#\/home$/);
  const greeting = page.locator(".new-chat");
  await expect(greeting.getByRole("heading", { level: 2 })).toHaveText(/^Good (morning|afternoon|evening)\.$/);
  await expect(greeting).toContainText("1 approval waits for you.");
  await expect(greeting).not.toContainText("How can I help today?");
  await expect(greeting.locator(".mk.e-firm")).toBeVisible();
});

test("the visor opens the home page from a chat, and the home page has a bell and, on a phone, a gear (#761)", async ({
  page,
}) => {
  await logIn(page);
  // The visor leaves a chat for the home page, and the chat stays in the list.
  const chat = "A quiet morning walk by the river";
  await sendFirstMessage(page, chat);
  await expect(page).toHaveURL(/#\/chats\/[0-9a-f-]{36}$/);
  const title = page.getByRole("heading", { level: 1 });
  await page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor").click();
  await expect(page).toHaveURL(/#\/home$/);
  // The home page is not the New chat page (#1037): its header has no title on screen and no engine line.
  await expect(title).toHaveText("Home");
  await expect(title).toHaveClass(/visually-hidden/);
  await expect(page.locator(".main-header .sub")).toHaveCount(0);
  const buttons = page.locator(".home-buttons");
  const bell = buttons.getByRole("button", { name: /^Notifications/ });
  await expect(bell).toBeVisible();
  // The buttons sit at the right of the header, on the row of the title.
  const header = await page.locator(".main-header").boundingBox();
  const box = await buttons.boundingBox();
  expect(header!.x + header!.width - (box!.x + box!.width)).toBeLessThan(40);
  expect(box!.y).toBeLessThan(header!.y + header!.height);
  const gear = buttons.getByRole("button", { name: /^Settings/ });
  if (test.info().project.name === "desktop") {
    // A computer keeps Settings at the foot of the rail.
    await expect(gear).toHaveCount(0);
    await expect(
      page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^Settings/ }),
    ).toBeVisible();
  } else await expect(gear).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: /^Chats/ })
    .click();
  await openList(page);
  await expect(
    page.getByRole("navigation", { name: "Chats" }).getByRole("button", { name: chat }).first(),
  ).toBeVisible();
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

test("on a phone, the ☰ of the home page lists every page, and a tap opens one (#1037)", async ({ page }) => {
  await logIn(page);
  await page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor").click();
  await expect(page).toHaveURL(/#\/home$/);
  const menuButton = page.getByRole("button", { name: "All pages" });
  if (test.info().project.name === "desktop") {
    // A computer's rail shows every page, so its home page has no menu.
    await expect(menuButton).toHaveCount(0);
    return;
  }
  await menuButton.click();
  const menu = page.getByRole("menu", { name: "Pages" });
  for (const name of [
    "Chats",
    "Projects",
    "Files",
    "Schedules",
    "Cases",
    "People",
    "Inventory",
    "Pets",
    "Periods",
    "Settings",
  ])
    await expect(menu.getByRole("menuitem", { name, exact: true })).toBeVisible();
  // Schedules has no tab on a phone by default, so the menu is its way in.
  await menu.getByRole("menuitem", { name: "Schedules", exact: true }).click();
  await expect(page).toHaveURL(/#\/schedules$/);
  // In Chats, the ☰ still shows the chat list.
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: /^Chats/ })
    .click();
  await expect(page.getByRole("button", { name: "All pages" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Show the list/ })).toBeVisible();
});

test("the nav visor wears the Project eyes in Projects on a phone only, even on a special day", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-25T12:00:00"));
  await logIn(page);
  const visor = page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor .mk");
  // At rest, the visor wears the eyes of the day.
  await expect(visor).toHaveClass(/festive/);
  await expect(visor).toHaveClass(/f-spin/);
  await expect(visor).not.toHaveClass(/project-eyes/);
  await openProjects(page);
  // The tab is current first, so the computer check below does not pass before the page renders.
  await expect(page.getByRole("button", { name: projectsButton })).toHaveAttribute("aria-current", "page");
  if (test.info().project.name === "phone") {
    // The mode tells the person more than the day, so it wins.
    await expect(visor).toHaveClass(/project-eyes/);
    await expect(visor).not.toHaveClass(/festive/);
  } else {
    await expect(visor).not.toHaveClass(/project-eyes/);
  }
  await page.getByRole("button", { name: chatsButton }).click();
  await expect(visor).not.toHaveClass(/project-eyes/);
  await expect(visor).toHaveClass(/festive/);
});

test("the Settings home page shows Eva's status", async ({ page }) => {
  await logIn(page);
  await openSettings(page);
  const card = page.getByRole("region", { name: "Status" });
  for (const label of ["Version", "This machine", "Chats", "Vault sync", "Phone access", "Problems", "Location"]) {
    await expect(card.getByRole("term").filter({ hasText: label })).toBeVisible();
  }
});

test("the Settings home page lists where each setting lives, and a row opens its card (issue 310)", async ({
  page,
}) => {
  await logIn(page);
  await openSettings(page);
  await page.getByRole("button", { name: "See where each setting lives" }).click();
  const dialog = page.getByRole("dialog", { name: "Where each setting lives" });
  for (const heading of ["In your vault", "On this machine only", "In this browser only"]) {
    await expect(dialog.getByRole("heading", { name: new RegExp(heading) })).toBeVisible();
  }
  // A setting with no page is a row of text that says how to change it, not a button.
  await expect(dialog.getByText("eva settings set voice.language")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Voice note language/ })).toHaveCount(0);
  await dialog.getByRole("button", { name: /Appearance/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Personalize");
  expect(new URL(page.url()).hash).toBe("#/settings/personalize/appearance");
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

/**
 * Makes an empty Assistant chat, opens it, and returns its session id. The New chat button makes
 * no chat until the first message, so the request goes to the API.
 */
async function newChat(page: Page): Promise<string> {
  const created = await page.request.post("/api/sessions", { data: { mode: "assistant" } });
  const { id } = (await created.json()) as { id: string };
  await page.goto(`/#/chat/${id}`);
  await expect(page).toHaveURL(new RegExp(`#/chats/${id}$`));
  await expect(page.locator(".sidebar .list-item").first()).toHaveAttribute("aria-current", "true");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New chat");
  return id;
}

function textEvent(sessionId: string, text: string): string {
  return JSON.stringify({ kind: "text", text, messageId: "stale", sessionId, seq: 1, at: new Date().toISOString() });
}

/** Passes the event stream through, and keeps each connection so a test can drop it. */
async function routeEvents(page: Page): Promise<WebSocketRoute[]> {
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/api\/events(\?devices)?$/, (socket) => {
    socket.connectToServer();
    sockets.push(socket);
  });
  return sockets;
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
  // The live answer shows its steps open until the turn ends, so wait for the stored one and its Retry button.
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
  // A running turn shows its steps open. The earlier message shows whole, among the other steps.
  const answer = page.locator(".message.answer").first();
  await expect(answer.getByRole("button", { name: "Hide 2 steps, 1 message" })).toContainText("1 message");
  const steps = answer.getByRole("list", { name: "Steps" }).getByRole("listitem");
  await expect(steps).toHaveText([`Message${first}`, /Command\s+ls notes/, "Show only the messages"]);
  await answer.getByRole("button", { name: "Show only the messages" }).click();
  await expect(steps).toHaveText([`Message${first}`, "Show the commands too"]);
  await answer.getByRole("button", { name: "Show the commands too" }).click();
  await expect(steps).toHaveCount(3);
  await expect(page.getByRole("button", { name: /Show the whole answer/ })).toHaveCount(0);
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
  await page.getByRole("button", { name: "Send" }).first().click();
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

test("a voice note puts what Eva heard in the box, and the person sends it as text (issue 658)", async ({ page }) => {
  // A tone stands in for the microphone, so no browser flag and no real device is needed.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => {
      const context = new AudioContext();
      const tone = context.createOscillator();
      const output = context.createMediaStreamDestination();
      tone.connect(output);
      tone.start();
      return Promise.resolve(output.stream);
    };
  });
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...status, voiceNotes: true } });
  });
  let audioType = "";
  let release = (): void => undefined;
  const textWaits = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/api\/transcribe\?note=/, async (route) => {
    audioType = (await route.request().headerValue("content-type")) ?? "";
    await textWaits;
    await route.fulfill({ json: { text: "Hello from my voice" } });
  });
  await page.route(/\/api\/transcribe\/progress\?note=/, async (route) => {
    await route.fulfill({ json: { wait: { share: 0.4, leftMs: 20_000 } } });
  });
  await logIn(page);
  await newChat(page);
  await page.getByRole("button", { name: "Record a voice note" }).first().click();
  await expect(page.getByRole("status").filter({ hasText: /Recording \d:\d\d/ })).toBeVisible();
  await page.getByRole("button", { name: "Stop the recording" }).click();

  // While Eva works, the bar shows how far the note is and the time left (#1303).
  await expect(page.locator(".progress-percent")).toHaveText("40% · About 20 s left");
  await expect(page.getByRole("progressbar", { name: "Eva turns the voice note into text" })).toHaveAttribute(
    "aria-valuenow",
    "40",
  );
  release();

  // The text waits in the box, so the person can fix a word that Eva heard wrong.
  const composer = page.getByRole("textbox", { name: "Message" }).first();
  await expect(composer).toHaveValue("Hello from my voice");
  expect(audioType).toMatch(/^audio\//);
  await expect(page.locator(".message.user")).toHaveCount(0);
  await composer.fill("Hello from my fixed voice");
  await page.getByRole("button", { name: "Send" }).first().click();
  await expect(page.locator(".message.user", { hasText: "Hello from my fixed voice" })).toBeVisible();
  await expect(page.locator(".message.answer").first()).toContainText("Hello from my fixed voice");
  await expect(page.locator(".message.user audio")).toHaveCount(0);
});

test("a microphone that the person allows after leaving the chat goes off at once (issue 1072)", async ({ page }) => {
  // The browser's question waits until the test answers it, as a person who reads it would.
  await page.addInitScript(() => {
    const holder = window as unknown as { allowMicrophone?: () => void; microphone?: MediaStream };
    navigator.mediaDevices.getUserMedia = () =>
      new Promise((resolve) => {
        holder.allowMicrophone = () => {
          const context = new AudioContext();
          const output = context.createMediaStreamDestination();
          context.createOscillator().connect(output);
          holder.microphone = output.stream;
          resolve(output.stream);
        };
      });
  });
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...status, voiceNotes: true } });
  });
  await logIn(page);
  await newChat(page);
  await page.getByRole("button", { name: "Record a voice note" }).first().click();
  await page.waitForFunction(() => "allowMicrophone" in window);
  await openSettings(page);
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { allowMicrophone: () => void }).allowMicrophone());
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { microphone: MediaStream }).microphone.getTracks().map((track) => track.readyState),
      ),
    )
    .toEqual(["ended"]);
});

test("an attached file reaches the agent as its vault path, and a removed one does not (issue 409)", async ({
  page,
}) => {
  await logIn(page);
  await newChat(page);
  const picker = page.locator(".composer input[type=file]:not([accept])");
  await picker.setInputFiles([
    { name: "receipt.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 demo") },
    { name: "extra.txt", mimeType: "text/plain", buffer: Buffer.from("not this one") },
  ]);
  const attached = page.getByRole("list", { name: "Attached files" });
  await expect(attached.getByRole("listitem")).toHaveCount(2);
  await page.getByRole("button", { name: "Remove extra.txt" }).click();
  await expect(attached.getByRole("listitem")).toHaveCount(1);
  await page.getByRole("textbox", { name: "Message" }).fill("What is this?");
  await page.getByRole("button", { name: "Send", exact: true }).click();

  const message = page.locator(".message.user").last();
  await expect(message).toContainText("What is this?");
  // The bubble shows the file, not the note that tells the agent where it is (#1302).
  const file = message.getByRole("link", { name: /^Open receipt-[0-9a-f]{12}\.pdf$/ });
  await expect(file).toBeVisible();
  await expect(message).not.toContainText("saved as");
  await expect(message).not.toContainText("extra");
  await expect(page.getByRole("list", { name: "Attached files" })).toHaveCount(0);
  await expect(page.locator(".message.answer").first()).toContainText(".eva/scratch/received/receipt-");
});

test("an @ mentions a project and a vault file, and the agent gets where they are (issue 657)", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  const search = page.getByRole("listbox", { name: "Mention a project or a file" });
  await box.pressSequentially("Plan @exam");
  await expect(search.getByRole("option", { name: /Example app/ })).toBeVisible();
  await box.press("Enter");
  await expect(search).toHaveCount(0);
  await expect(box).toHaveValue("Plan @project:2025-03-02-1015-example-app ");

  await box.pressSequentially("with @trips");
  await search.getByRole("option", { name: /2027-trips\.md/ }).click();
  await expect(box).toHaveValue("Plan @project:2025-03-02-1015-example-app with @file:Journal/2027-trips.md ");
  await page.getByRole("button", { name: "Send", exact: true }).click();

  const message = page.locator(".message.user").last();
  await expect(message).toContainText(
    'is the project "Example app", in the folder Projects/2025-03-02-1015-example-app',
  );
  await expect(message).toContainText("[@file:Journal/2027-trips.md is the file Journal/2027-trips.md of the vault]");
  // The demo engine echoes the last line of the message, so the note reached the agent.
  await expect(page.locator(".message.answer").first()).toContainText("the file Journal/2027-trips.md of the vault");
});

test("in a chat in a clone, an @ gives a vault file as a copy, with no vault path (#706)", async ({ page }) => {
  await logIn(page);
  await openExampleApp(page);
  await newProjectChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  // A project's folder would name the vault, so a chat in a clone mentions files only.
  const search = page.getByRole("listbox", { name: "Mention a file", exact: true });
  await box.pressSequentially("Read @trips");
  await expect(search.getByRole("option", { name: /2027-trips\.md/ })).toBeVisible();
  await expect(search.getByRole("option", { name: /Example app/ })).toHaveCount(0);
  // A clone chat never lists the projects, so a project wait would never end.
  await expect(search.getByText("Projects", { exact: true })).toHaveCount(0);
  await expect(search.getByRole("progressbar", { name: "Eva lists the projects" })).toHaveCount(0);
  await search.getByRole("option", { name: /2027-trips\.md/ }).click();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  // The demo engine echoes the last line of the message: the note of the copy, in the clone.
  await answerInNewClone(page, "is the file .mentions/2027-trips-");
  const answer = page.locator(".message.answer").filter({ hasText: ".mentions/" }).first();
  await expect(answer).toContainText(/is the file \.mentions\/2027-trips-[0-9a-f]{12}\.md/);
  await expect(answer).not.toContainText("Journal/");
});

test("Escape closes the @ search, and an email address opens none", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  const search = page.getByRole("listbox", { name: "Mention a project or a file" });
  await box.pressSequentially("Write to me@exam");
  await expect(search).toHaveCount(0);
  await box.pressSequentially(" @");
  await expect(search).toBeVisible();
  await box.press("Escape");
  await expect(search).toHaveCount(0);
  // A phone has no Escape key: a tap outside the box closes the search too.
  await box.pressSequentially(" @");
  await expect(search).toBeVisible();
  await page.getByRole("heading", { level: 1 }).click();
  await expect(search).toHaveCount(0);
  await box.fill("");
});

test("New chat on a project page opens a chat with Eva that mentions the project (issue 657)", async ({ page }) => {
  await logIn(page);
  await openExampleApp(page);
  await page.locator(".main-header > .more-picker > button").filter({ hasText: "New chat" }).click();
  // On a phone the button is at the left, and the whole menu must stay on the screen.
  const menu = await page.getByRole("menu", { name: "New chat" }).boundingBox();
  expect(menu?.x).toBeGreaterThanOrEqual(0);
  await page.getByRole("menuitem", { name: "With Eva" }).click();
  await expect(page).toHaveURL(/#\/chats\/new$/);
  const box = page.getByRole("region", { name: "New chat", exact: true }).getByRole("textbox", { name: "Message" });
  await expect(box).toHaveValue(/^@project:2025-03-02-1015-example-app /);
  // Other tests share the New chat page, so its text goes away.
  await box.fill("");
});

test("a pasted image and a dropped file attach like a picked file", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  await box.evaluate((textarea) => {
    const clipboard = new DataTransfer();
    clipboard.items.add(new File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" }));
    textarea.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }));
  });
  const dropped = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["notes"], "notes.txt", { type: "text/plain" }));
    return transfer;
  });
  await page.locator(".composer-box").dispatchEvent("dragover", { dataTransfer: dropped });
  await page.locator(".composer-box").dispatchEvent("drop", { dataTransfer: dropped });
  const attached = page.getByRole("list", { name: "Attached files" });
  await expect(attached.getByRole("listitem")).toHaveCount(2);
  await expect(attached).toContainText("image.png");
  await expect(attached).toContainText("notes.txt");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const message = page.locator(".message.user").last();
  // These bytes are no real image, so the image shows as a file too (#1302).
  await expect(message.getByRole("link", { name: /^Open image-[0-9a-f]{12}\.png$/ })).toBeVisible();
  await expect(message.getByRole("link", { name: /^Open notes-[0-9a-f]{12}\.txt$/ })).toBeVisible();
  await waitUntilNewestChatSeen(page);
});

test("a link pasted over selected text makes a Markdown link, and undo takes it back (issue 1228)", async ({
  page,
}) => {
  await logIn(page);
  await newChat(page);
  const box = page.getByRole("textbox", { name: "Message" });
  const paste = (text: string): Promise<void> =>
    box.evaluate((textarea, pasted) => {
      const clipboard = new DataTransfer();
      clipboard.setData("text/plain", pasted);
      textarea.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }),
      );
    }, text);
  await box.fill("read the docs first");
  await box.evaluate((textarea: HTMLTextAreaElement) => textarea.setSelectionRange(5, 13));
  await paste("https://example.com");
  await expect(box).toHaveValue("read [the docs](https://example.com) first");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(box).toHaveValue("read the docs first");
  // Other tests share the New chat page, so its text goes away.
  await box.fill("");
});

test("a refused file leaves the box and says why (issue 409)", async ({ page }) => {
  await page.route("**/api/files/received*", async (route) => {
    await route.fulfill({ status: 413, json: { error: "Eva takes files up to 25 MB only." } });
  });
  await logIn(page);
  await newChat(page);
  await page
    .locator(".composer input[type=file]:not([accept])")
    .setInputFiles({ name: "video.mp4", mimeType: "video/mp4", buffer: Buffer.from("too big") });
  await expect(page.getByRole("alert")).toContainText("Eva takes files up to 25 MB only.");
  await expect(page.getByRole("list", { name: "Attached files" })).toHaveCount(0);
});

test("without voice notes, the microphone leads to the button that installs them", async ({ page }) => {
  let installs = 0;
  await page.route("**/api/voice-notes/install", async (route) => {
    installs += 1;
    await route.fulfill({ json: { ok: true, message: "Installed voice notes. Press Restart Eva to turn them on." } });
  });
  await logIn(page);
  await newChat(page);
  await page.getByRole("button", { name: "Set up voice notes" }).first().click();
  await expect(page).toHaveURL(/#\/settings\/updates\/versions$/);
  const row = page.locator("dd", { hasText: "Off, needs" });
  await expect(row).toContainText("speech model");
  await row.getByRole("button", { name: "Install" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Installed voice notes" })).toBeVisible();
  expect(installs).toBe(1);
});

/** Plays the status with these open problems, and with the sync state changed as given. */
async function routeProblems(
  page: Page,
  problems: readonly { key: string; level: "warn" | "error"; message: string; hidden?: boolean }[],
  vaultSync: Record<string, unknown> = {},
): Promise<void> {
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = (await response.json()) as Record<string, unknown> & { vaultSync: Record<string, unknown> };
    await route.fulfill({
      response,
      json: {
        ...status,
        vaultSync: { ...status.vaultSync, ...vaultSync },
        problems: problems.map((problem) => problem.message),
        problemDetails: problems,
      },
    });
  });
}

/** Opens the home page with the visor, and returns its bell (#761). */
async function openHomeBell(page: Page): Promise<Locator> {
  await page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor").click();
  await expect(page).toHaveURL(/#\/home$/);
  return page.locator(".home-buttons").getByRole("button", { name: /^Notifications/ });
}

/** Opens the notification center with the bell of the home page (#761). */
async function openCenter(page: Page): Promise<void> {
  await (await openHomeBell(page)).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Notifications");
}

test("the visor counts the open problems, and its center lists each with the button that fixes it", async ({
  page,
}) => {
  await routeProblems(page, [
    { key: "update", level: "error", message: "The update install failed." },
    { key: "schedule:lunch", level: "warn", message: "The schedule Lunch failed." },
  ]);
  await logIn(page);
  const visor = page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor");
  await expect(visor).toHaveAccessibleName("Eva: 2 problems need you");
  await expect(visor.locator(".nav-badge")).toHaveText("2");
  // An unread error makes the crosses glow red and pulse.
  await expect(visor.locator(".mk")).toHaveClass(/alarm/);
  // No page shows the problems as a banner anymore.
  await expect(page.getByRole("region", { name: "Needs you" })).toHaveCount(0);
  // The bell of the home page shows the same count as the visor (#761).
  const bell = await openHomeBell(page);
  await expect(bell).toHaveAccessibleName("Notifications: 2 problems need you");
  await expect(bell.locator(".nav-badge.bad")).toHaveText("2");
  await bell.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Notifications");
  await expect(visor).not.toHaveAttribute("aria-current", "page");
  // The person already looks, so the error stays still.
  await expect(visor.locator(".mk")).not.toHaveClass(/alarm/);
  const needs = page.getByRole("region", { name: "Needs you" });
  await expect(needs).toContainText("The update install failed.");
  await needs.getByRole("button", { name: "Open schedules" }).click();
  await expect(page.getByRole("heading", { name: "Schedules" })).toBeVisible();
  await openCenter(page);
  await page.getByRole("region", { name: "Needs you" }).getByRole("button", { name: "Open Settings" }).click();
  // Settings opens on the card that fixes the problem, as a search result does (#799).
  await expect(page).toHaveURL(/#\/settings\/updates\/eva-updates$/);
  await expect(page.getByRole("region", { name: "Eva updates" })).toBeInViewport();
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the vault structure warning opens Settings on the Vault structure card (#801)", async ({ page }) => {
  await routeProblems(page, [
    {
      key: "vault_structure",
      level: "warn",
      message: "A new vault structure (version 3) is ready. Your vault is at version 2.",
    },
  ]);
  await logIn(page);
  await openCenter(page);
  const needs = page.getByRole("region", { name: "Needs you" });
  await expect(needs).toContainText("A new vault structure (version 3) is ready.");
  await expect(needs.getByRole("button", { name: "Dismiss" })).toBeVisible();
  await needs.getByRole("button", { name: "Open Settings" }).click();
  await expect(page).toHaveURL(/#\/settings\/vault\/vault-structure$/);
  await expect(page.getByRole("region", { name: "Vault structure" })).toBeInViewport();
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the center keeps its settings gear beside the title, and its two tabs below (#1315)", async ({ page }) => {
  const entry = { seq: 1, key: "update", level: "news", message: "Eva updated to 9.9.9.", read: false };
  await page.route("**/api/notifications", (route) =>
    route.fulfill({ json: { entries: [{ ...entry, at: new Date().toISOString() }] } }),
  );
  await logIn(page);
  await openCenter(page);
  const title = await page.getByRole("heading", { name: "Notifications", level: 1 }).boundingBox();
  const gear = page.locator(".notification-center").getByRole("button", { name: /^Settings/ });
  const gearBox = await gear.boundingBox();
  // The gear shares the row of the title, at its right, on a computer and on a phone.
  expect(gearBox!.y).toBeLessThan(title!.y + title!.height);
  expect(gearBox!.x).toBeGreaterThan(title!.x + title!.width);
  // The "?" of the page sits just after the title, on its line, not beside the gear (#1327).
  const help = await page.getByRole("link", { name: /^Help: / }).boundingBox();
  // The heading's box can be wider than its words, so measure the words.
  const titleEnd = await page.getByRole("heading", { name: "Notifications", level: 1 }).evaluate((heading) => {
    const range = document.createRange();
    range.selectNodeContents(heading);
    return range.getBoundingClientRect().right;
  });
  expect(help!.x - titleEnd).toBeLessThan(24);
  expect(Math.abs(help!.y + help!.height / 2 - (title!.y + title!.height / 2))).toBeLessThan(3);
  const tabs = page.getByRole("tablist", { name: "Notifications" });
  await expect(tabs.getByRole("tab")).toHaveText([/^Problems/, /^Updates/]);
  const problemsTab = await tabs.getByRole("tab", { name: /^Problems/ }).boundingBox();
  // The header lines up with the column of the content.
  expect(Math.abs(title!.x - problemsTab!.x)).toBeLessThan(2);
  // "Mark all as read" reads the updates, so it shows on their tab only.
  await tabs.getByRole("tab", { name: /^Problems/ }).click();
  await expect(page.getByRole("button", { name: "Mark all as read" })).toHaveCount(0);
  await tabs.getByRole("tab", { name: /^Updates/ }).click();
  await expect(page.getByRole("button", { name: "Mark all as read" })).toBeVisible();
  await gear.click();
  await expect(page).toHaveURL(/#\/settings/);
});

/** Plays the problems as Eva keeps them, with each dismiss, snooze and bring back that the page sends (#1315). */
async function routeProblemMarks(
  page: Page,
  problems: { key: string; level: "warn" | "error"; message: string; hidden: boolean; snoozedUntil?: string }[],
): Promise<unknown[]> {
  const sent: unknown[] = [];
  const status = async (route: Route, url: string): Promise<void> => {
    const response = await route.fetch({ url });
    const json = (await response.json()) as Record<string, unknown>;
    await route.fulfill({
      json: { ...json, problems: problems.map((problem) => problem.message), problemDetails: problems },
    });
  };
  await page.route("**/api/status", (route) => status(route, route.request().url()));
  for (const path of ["hide", "show"]) {
    await page.route(`**/api/problems/${path}`, async (route) => {
      const body = route.request().postDataJSON() as { key: string; until?: string };
      sent.push({ path, ...body });
      const problem = problems.find((candidate) => candidate.key === body.key);
      if (problem !== undefined) {
        problem.hidden = path === "hide";
        if (body.until === undefined) delete problem.snoozedUntil;
        else problem.snoozedUntil = body.until;
      }
      await status(route, route.request().url().replace(`/api/problems/${path}`, "/api/status"));
    });
  }
  return sent;
}

test("a problem can be snoozed until tomorrow, dismissed, and brought back (#1315)", async ({ page }) => {
  const sent = await routeProblemMarks(page, [
    { key: "update", level: "warn", message: "Eva could not check for updates for 2 hours.", hidden: false },
    {
      key: "machine:laptop:windows_search",
      level: "warn",
      message: "On laptop: Windows Search failed.",
      hidden: false,
    },
  ]);
  await logIn(page);
  const visor = page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor");
  await expect(visor).toHaveAccessibleName("Eva: 2 problems need you");
  await openCenter(page);
  await expect(page.getByRole("tab", { name: /^Problems/ })).toHaveAttribute("aria-selected", "true");
  const needs = page.getByRole("region", { name: "Needs you" });
  // A problem of another computer gets the same buttons: the phone can set it aside.
  const laptop = needs.locator(".notice").filter({ hasText: "Windows Search" });
  await laptop.getByRole("button", { name: "Remind me tomorrow" }).click();
  await expect(needs).not.toContainText("Windows Search");
  await needs
    .locator(".notice")
    .filter({ hasText: "check for updates" })
    .getByRole("button", { name: "Dismiss" })
    .click();
  await expect(visor).toHaveAccessibleName(/^Eva: Eva is online/);
  await expect(visor.locator(".nav-badge")).toHaveCount(0);
  const folded = page.locator(".center-set-aside");
  await expect(folded.locator("summary")).toHaveText("Snoozed and dismissed (2)");
  await folded.locator("summary").click();
  const aside = page.getByRole("region", { name: "Snoozed and dismissed" });
  await expect(aside.locator(".notice").filter({ hasText: "Windows Search" })).toContainText(
    "Snoozed · Back tomorrow at",
  );
  await expect(aside.locator(".notice").filter({ hasText: "check for updates" })).toContainText("Dismissed");
  await aside
    .locator(".notice")
    .filter({ hasText: "check for updates" })
    .getByRole("button", { name: "Bring back" })
    .click();
  await expect(needs).toContainText("Eva could not check for updates");
  await expect(visor).toHaveAccessibleName("Eva: 1 problem needs you");
  // The page shows each tap at once, so the last request can still be on its way.
  await expect.poll(() => sent.length).toBe(3);
  const [snooze, dismiss, bringBack] = sent as { path: string; key: string; until?: string }[];
  expect(snooze?.key).toBe("machine:laptop:windows_search");
  // The page sends 09:00 tomorrow on the device's clock.
  const until = new Date(snooze?.until ?? "");
  expect([until.getHours(), until.getMinutes()]).toEqual([9, 0]);
  expect(dismiss).toEqual({ path: "hide", key: "update" });
  expect(bringBack).toEqual({ path: "show", key: "update" });
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a set-aside problem changes no face, and the home line about a problem opens the center (#1315)", async ({
  page,
}) => {
  const problems = [
    { key: "machine:laptop:windows_search", level: "warn", message: "On laptop: Windows Search failed.", hidden: true },
  ] as { key: string; level: "warn" | "error"; message: string; hidden: boolean }[];
  await routeProblemMarks(page, problems);
  await logIn(page);
  await openCenter(page);
  // The demo can have setup steps left, so the center can open on either tab.
  await page.getByRole("tab", { name: /^Problems/ }).click();
  // The folded list counts the problem, so the status with it has loaded.
  await expect(page.locator(".center-set-aside summary")).toHaveText("Snoozed and dismissed (1)");
  await page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor").click();
  await expect(page).toHaveURL(/#\/home$/);
  // The greeting shows, so a missing line means that no problem needs the person.
  await expect(page.locator(".new-chat").first()).toBeVisible();
  await expect(page.getByText(/problems? (needs you|need you|is still open)/)).toHaveCount(0);
  await openCenter(page);
  await page.getByRole("tab", { name: /^Problems/ }).click();
  await page.locator(".center-set-aside summary").click();
  await page.getByRole("region", { name: "Snoozed and dismissed" }).getByRole("button", { name: "Bring back" }).click();
  await page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor").click();
  const line = page.getByRole("button", { name: "1 problem needs you." });
  await line.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Notifications");
  await expect(page.getByRole("region", { name: "Needs you" })).toContainText("Windows Search failed.");
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a dismiss that fails brings the problem back and says why", async ({ page }) => {
  await routeProblems(page, [{ key: "update", level: "warn", message: "Eva could not check for updates." }]);
  await page.route("**/api/problems/hide", (route) =>
    route.fulfill({ status: 500, json: { error: "Eva could not save the hidden problems." } }),
  );
  await logIn(page);
  await openCenter(page);
  const needs = page.getByRole("region", { name: "Needs you" });
  await needs.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByRole("alert")).toContainText("Eva could not save the hidden problems.");
  await expect(needs.getByRole("button", { name: "Dismiss" })).toBeVisible();
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the center lists the history by day, and marks an entry or every entry as read (#566)", async ({ page }) => {
  const at = new Date().toISOString();
  let entries = [
    { seq: 1, key: "update", level: "news", message: "Eva updated to 9.9.9.", at, read: false },
    { seq: 2, key: "telegram_poll", level: "resolved", message: "Telegram works again.", at, read: false },
  ];
  // With no setup step left, only the history lights the dot.
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...status, setupMissing: 0 } });
  });
  await page.route("**/api/notifications", (route) => route.fulfill({ json: { entries } }));
  const reads: unknown[] = [];
  await page.route("**/api/notifications/read", async (route) => {
    const body = route.request().postDataJSON() as { seqs?: number[]; all?: true };
    reads.push(body);
    entries = entries.map((entry) =>
      body.all === true || body.seqs?.includes(entry.seq) ? { ...entry, read: true } : entry,
    );
    await route.fulfill({ json: { entries } });
  });
  await logIn(page);
  const visor = page.getByRole("navigation", { name: "Main" }).locator(".main-nav-visor");
  await expect(visor.locator(".nav-dot")).toBeVisible();
  // The bell of the home page shows the same dot (#761).
  const bell = await openHomeBell(page);
  await expect(bell).toHaveAccessibleName("Notifications: something new waits");
  await expect(bell.locator(".nav-dot")).toBeVisible();
  await bell.click();
  await page.getByRole("tab", { name: /^Updates/ }).click();
  const earlier = page.getByRole("region", { name: "Updates" });
  await expect(earlier).toContainText("Today");
  await expect(earlier.getByRole("button").first()).toContainText("Telegram works again.");
  await earlier.getByRole("button", { name: /Eva updated to 9\.9\.9/ }).click();
  await expect(earlier.getByRole("button", { name: /Eva updated/ }).locator(".unread-mark")).toHaveCount(0);
  await page.getByRole("button", { name: "Mark all as read" }).click();
  await expect(earlier.locator(".unread-mark")).toHaveCount(0);
  await expect(visor.locator(".nav-dot")).toHaveCount(0);
  expect(reads).toEqual([{ seqs: [1] }, { all: true }]);
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a tap on an update explains it; an open problem keeps its entries on the Problems tab (#599, #1315)", async ({
  page,
}) => {
  const at = new Date().toISOString();
  const entries = [
    { seq: 1, key: "template_alignment", level: "warn", message: "A vault file has a new version.", at, read: true },
    { seq: 2, key: "template_alignment", level: "resolved", message: "The vault files match again.", at, read: false },
    { seq: 3, key: "schedule:lunch", level: "error", message: "The schedule Lunch failed.", at, read: true },
  ];
  await routeProblems(page, [{ key: "schedule:lunch", level: "error", message: "The schedule Lunch failed." }]);
  await page.route("**/api/notifications", (route) => route.fulfill({ json: { entries } }));
  const reads: unknown[] = [];
  await page.route("**/api/notifications/read", async (route) => {
    reads.push(route.request().postDataJSON());
    await route.fulfill({ json: { entries: entries.map((entry) => ({ ...entry, read: true })) } });
  });
  await logIn(page);
  await openCenter(page);
  await page.getByRole("tab", { name: /^Updates/ }).click();
  const earlier = page.getByRole("region", { name: "Updates" });
  const solved = earlier.getByRole("button", { name: /The vault files match again/ });
  await expect(solved).toHaveAttribute("aria-expanded", "false");
  await solved.click();
  await expect(solved).toHaveAttribute("aria-expanded", "true");
  // The tap still marks the entry as read.
  await expect(solved.locator(".unread-mark")).toHaveCount(0);
  expect(reads).toEqual([{ seqs: [2] }]);
  const details = earlier.locator(".center-details");
  await expect(details).toContainText("Vault template");
  await expect(details).toContainText("standard files");
  await expect(details).toContainText("This problem is solved.");
  await expect(details.getByRole("listitem")).toHaveCount(2);
  // A second tap closes the details.
  await solved.click();
  await expect(details).toHaveCount(0);
  // The entries of an open problem stay with the problem, on the Problems tab (#1315).
  await expect(earlier).not.toContainText("The schedule Lunch failed.");
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a note conflict opens from the center, and the last pick closes it", async ({ page }) => {
  await routeProblems(page, [{ key: "vault_sync", level: "error", message: "Notes/plan.md has a conflict." }], {
    status: "conflict",
  });
  await page.route("**/api/vault/conflicts", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: { state: { status: "conflict" }, conflicts: [planConflict] } });
      return;
    }
    await page.unroute("**/api/status");
    await route.fulfill({
      json: {
        found: true,
        conflicts: [],
        state: { status: "ok", lastCommitAt: null, lastPushAt: null, lastError: null, withheldFiles: [] },
      },
    });
  });
  await logIn(page);
  await openCenter(page);
  await page.getByRole("region", { name: "Needs you" }).getByRole("button", { name: "Pick a version" }).click();
  const dialog = page.getByRole("dialog", { name: "Note conflicts" });
  await expect(dialog).toContainText("Eva kept both. Pick the one to keep.");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("region", { name: "Needs you" }).getByRole("button", { name: "Pick a version" }).click();
  await expect(dialog.getByText("- [ ] Buy coffee")).toBeVisible();
  await dialog.getByRole("button", { name: "Keep mine: Notes/plan.md" }).click();
  await expect(dialog).toHaveCount(0);
  // The demo still has setup steps, so the part stays, without the conflict.
  await expect(page.getByRole("region", { name: "Needs you" })).not.toContainText("Notes/plan.md has a conflict.");
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a failure that Settings fixes offers the way there", async ({ page }) => {
  await logIn(page);
  await page.route("**/api/sessions", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 500,
          json: { error: "The engine claude-code is not available.", code: "engine_failed" },
        })
      : route.continue(),
  );
  await sendFirstMessage(page, "A chat that fails to start");
  await expect(page.getByRole("alert")).toContainText("The engine claude-code is not available.");
  await page.getByRole("alert").getByRole("button", { name: "Open Settings" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  // An engine failure names no engine, so Settings opens its AI engines page (#799).
  await expect(page).toHaveURL(/#\/settings\/engines$/);
});

test("Settings: Restart Eva in the header names the running chats, then restarts and waits for Eva", async ({
  page,
}) => {
  const restarts: string[] = [];
  await page.route("**/api/restart", async (route) => {
    restarts.push(route.request().method());
    await route.fulfill({ status: 202, json: { restarting: true } });
  });
  await logIn(page);
  const created = (await (await page.request.post("/api/sessions", { data: { mode: "assistant" } })).json()) as {
    id: string;
  };
  await page.request.post(`/api/sessions/${created.id}/rename`, { data: { title: "Plan the trip" } });
  // The demo engine answers at once, so the page sees this chat as running only through a changed status.
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...status, busySessionIds: [created.id] } });
  });
  await openSettings(page, "Updates");
  await page.getByRole("banner").getByRole("button", { name: "Restart Eva" }).click();
  const question = page.getByRole("alertdialog", { name: "Restart Eva" });
  await expect(question).toContainText('"Plan the trip" is running. A restart stops it. Restart Eva now?');
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);
  expect(restarts).toEqual([]);
  await page.getByRole("banner").getByRole("button", { name: "Restart Eva" }).click();
  await page.getByRole("alertdialog", { name: "Restart Eva" }).getByRole("button", { name: "Yes, restart" }).click();
  await expect(page.getByText("Eva restarted.")).toBeVisible({ timeout: 10_000 });
  expect(restarts).toEqual(["POST"]);
  await page.request.delete(`/api/sessions/${created.id}`);
});

test("Settings: the setup ring counts the done steps, and a failed test has its own mark", async ({ page }) => {
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string; state: string; lastCheck: unknown }[] };
    const progress = setup.progress.map((step) =>
      step.key === "engine"
        ? { ...step, state: "done", lastCheck: { ok: false, detail: "The token expired.", at: "2026-01-01T00:00:00Z" } }
        : // The steps before the engine are done, so the failed engine is the first step to do.
          { ...step, state: step.state === "missing" ? "done" : step.state },
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  await logIn(page);
  await openSettings(page, "Setup");
  const list = page.getByRole("region", { name: "Progress list" });
  await expect(list.getByRole("img", { name: /^\d+ of \d+ steps done$/ })).toBeVisible();
  await expect(list).toContainText(/Setup: \d+ steps? left/);
  const engine = list.locator(".step-link").filter({ hasText: "An AI engine" });
  await expect(engine.locator(".status-icon")).toHaveAttribute("aria-label", "Failed");
  await expect(engine).toContainText("Last test: The token expired.");
  // A failed step needs the person, so it keeps the main action, and its page says why.
  await expect(engine).toContainText("Set up");
  await engine.click();
  const step = page.getByRole("region", { name: "An AI engine" });
  await expect(step).toContainText("The last test failed.");
  // The test waits until this test lets it go, so this test sees the progress bar of the wait.
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/checks/*", async (route) => {
    await released;
    await route.fulfill({ json: { ok: false, detail: "The token expired." } });
  });
  await step.getByRole("button", { name: "Test An AI engine" }).click();
  await expect(step.getByRole("progressbar", { name: "Testing An AI engine…" })).toBeVisible();
  release();
  await expect(step.getByRole("progressbar")).toHaveCount(0);
});

test("Settings: a step left is amber, and only a failed step is red (issue #208)", async ({ page }) => {
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string; state: string; lastCheck: unknown }[] };
    const progress = setup.progress.map((step) =>
      step.key === "engine"
        ? { ...step, state: "done", lastCheck: { ok: false, detail: "The token expired.", at: "2026-01-01T00:00:00Z" } }
        : step.key === "vault"
          ? { ...step, state: "missing", lastCheck: null }
          : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  const token = (name: string): Promise<string> => tokenColour(page, name);
  await logIn(page);
  await openSettings(page);
  const bad = await token("--bad");
  const badBackground = await token("--bad-bg");
  const hero = page.getByRole("region", { name: "Setup" });
  await expect(hero).toContainText("Finish setting up Eva");
  expect(await style(hero, "borderTopColor")).not.toBe(bad);
  expect(await style(hero, "backgroundImage")).toBe("none");
  const count = (section: string): Locator =>
    page.locator(".section-card", { hasText: section }).getByLabel(/to set up/);
  expect(await style(count("Vault and sync"), "backgroundColor")).toBe(await token("--warn"));
  // The engine step failed its test, so its section's count is red, as the step is.
  await expect(count("AI engines")).toHaveAttribute("aria-label", "1 to set up, 1 failed");
  expect(await style(count("AI engines"), "backgroundColor")).toBe(bad);

  await openSettings(page, "Setup");
  const list = page.getByRole("region", { name: "Progress list" });
  const failed = list.locator(".step-link").filter({ hasText: "An AI engine" });
  const left = list.locator(".step-link").filter({ hasText: "Your vault" });
  expect(await style(failed.locator(".status-icon"), "backgroundColor")).toBe(bad);
  await expect(left.locator(".status-icon")).toHaveAttribute("aria-label", "Needs you");
  expect(await style(left.locator(".status-icon"), "backgroundColor")).toBe(await token("--warn-bg"));
  expect(await style(left, "backgroundColor")).not.toBe(badBackground);
  // The status icon shows the state. A coloured stripe on one edge looks dated.
  expect(await style(left, "borderLeftWidth")).toBe("0px");
  await left.click();
  const header = page.locator(".step-header");
  expect(await style(header, "borderTopWidth")).toBe("0px");
  expect(await style(header.locator(".callout"), "backgroundColor")).toBe(await token("--warn-bg"));
  expect(await style(header.locator(".pill"), "backgroundColor")).toBe(await token("--warn-bg"));
});

test("Settings: the vault step lists the repositories and clones the picked one, with no terminal", async ({
  page,
}) => {
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string }[] };
    const progress = setup.progress.map((step) =>
      step.key === "vault" ? { ...step, state: "missing", detail: "No vault yet." } : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  await page.route("**/api/settings", async (route) => {
    const response = await route.fetch();
    const settings = (await response.json()) as { secretsSet: Record<string, boolean> };
    await route.fulfill({ response, json: { ...settings, secretsSet: { ...settings.secretsSet, githubToken: true } } });
  });
  await page.route("**/api/vault/repositories", (route) =>
    route.fulfill({
      // Pushed most recently first, so the vault is not first on GitHub.
      json: [
        { fullName: "you/example-app", cloneUrl: "https://github.com/you/example-app.git", private: false },
        { fullName: "you/vault", cloneUrl: "https://github.com/you/vault.git", private: true },
      ],
    }),
  );
  const cloned: unknown[] = [];
  await page.route("**/api/vault/clone", async (route) => {
    cloned.push(route.request().postDataJSON());
    await route.fulfill({
      json: { folder: "/eva-home/vault", repository: "https://github.com/you/vault.git", problem: null },
    });
  });
  await logIn(page);
  await openSettings(page, "Setup");
  await page
    .getByRole("region", { name: "Progress list" })
    .getByRole("button", { name: /Step \d+ Your vault/ })
    .click();
  // The page asks for one path first and shows only its form.
  await expect(page.getByRole("button", { name: "I have a vault on GitHub" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Create a new vault" })).toHaveCount(0);
  // The repository with the default name comes first, and the step picks it already.
  const repositories = page.getByRole("radiogroup", { name: "Your repositories" }).getByRole("radio");
  await expect(repositories).toHaveCount(2);
  await expect(repositories.first()).toHaveAccessibleName(/you\/vault/);
  await expect(repositories.first()).toBeChecked();
  // A search shows only the matching repositories.
  const search = page.getByLabel("Your vault's repository");
  await search.fill("EXAMPLE");
  await expect(repositories).toHaveCount(1);
  await expect(repositories.first()).toHaveAccessibleName(/you\/example-app/);
  await search.fill("vault");
  await expect(repositories).toHaveCount(1);
  await expect(repositories.first()).toBeChecked();
  const clone = page.getByRole("button", { name: "Use this vault" });
  await clone.click();
  await expect(page.getByText("Cloned the vault into /eva-home/vault.")).toBeVisible();
  expect(cloned).toEqual([{ repository: "https://github.com/you/vault.git" }]);
  // The other path stays off after a clone, so a second click never starts a second vault.
  await page.getByRole("button", { name: "Start a new vault" }).click();
  // The other path is hidden, not closed, so its typed answers stay.
  await expect(page.getByLabel("Your vault's repository")).toBeHidden();
  await expect(page.getByRole("button", { name: "Create a new vault" })).toBeDisabled();
});

test("Settings: a new vault asks for its password twice before Eva creates it (#707)", async ({ page }) => {
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string }[] };
    const progress = setup.progress.map((step) =>
      step.key === "vault" ? { ...step, state: "missing", detail: "No vault yet." } : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  const created: { password?: string }[] = [];
  await page.route("**/api/vault/create", async (route) => {
    created.push(route.request().postDataJSON() as { password?: string });
    await route.fulfill({ json: { folder: "/eva-home/vault", repository: null, problem: null } });
  });
  await logIn(page);
  await openSettings(page, "Setup");
  await page
    .getByRole("region", { name: "Progress list" })
    .getByRole("button", { name: /Step \d+ Your vault/ })
    .click();
  await page.getByRole("button", { name: "Start a new vault" }).click();
  await page.getByLabel("A vault password").fill(vaultPassword);
  await page.getByLabel("The same password again").fill("not the same password");
  await page.getByRole("button", { name: "Create a new vault" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "The two passwords are not the same." })).toBeVisible();
  expect(created).toEqual([]);
  await page.getByLabel("The same password again").fill(vaultPassword);
  await page.getByRole("button", { name: "Create a new vault" }).click();
  await expect.poll(() => created.map((answers) => answers.password)).toEqual([vaultPassword]);
});

test("Settings: a token saved in the vault step lists the repositories at once", async ({ page }) => {
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string }[] };
    const progress = setup.progress.map((step) =>
      step.key === "vault" ? { ...step, state: "missing", detail: "No vault yet." } : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  await page.route("**/api/vault/repositories", (route) =>
    route.fulfill({ json: [{ fullName: "you/vault", cloneUrl: "https://github.com/you/vault.git", private: true }] }),
  );
  await logIn(page);
  await openSettings(page, "Setup");
  await page
    .getByRole("region", { name: "Progress list" })
    .getByRole("button", { name: /Step \d+ Your vault/ })
    .click();
  await expect(page.getByRole("button", { name: "Log in with GitHub" })).toBeVisible();
  await page.getByRole("button", { name: "Paste a token instead" }).click();
  await expect(page.getByRole("button", { name: "Open the GitHub step" })).toBeVisible();
  await page.getByLabel("GitHub token", { exact: true }).fill("ghp_e2e-vault-step-token");
  await page.getByRole("button", { name: "Save the GitHub token" }).click();
  await expect(page.getByRole("radio", { name: /you\/vault/ })).toBeChecked();
  await page.getByRole("button", { name: "Start a new vault" }).click();
  await expect(page.getByLabel("Name of the new private repository")).toHaveValue("vault");
  await page.request.delete("/api/secrets/githubToken");
});

test("Settings: the GitHub step logs in with a code, with no token to make (#243)", async ({ page }) => {
  let finishes = 0;
  await page.route("**/api/github/login", (route) =>
    route.fulfill({ json: { code: "WXYZ-1234", url: "https://github.com/login/device" } }),
  );
  // GitHub answers after the person types the code: the page shows the code while it waits.
  let allow: () => void = () => undefined;
  const allowed = new Promise<void>((resolve) => {
    allow = resolve;
  });
  await page.route("**/api/github/login/finish", async (route) => {
    finishes += 1;
    // A phone cuts the first long request when the browser goes to the background.
    if (finishes === 1) return route.abort("connectionreset");
    await allowed;
    await route.fulfill({ json: { restartNeeded: true } });
  });
  await logIn(page);
  await openSettings(page, "Setup");
  await page
    .getByRole("region", { name: "Progress list" })
    .getByRole("button", { name: /GitHub/ })
    .click();
  await expect(page.getByText("read and write all your GitHub repositories")).toBeVisible();
  // The hand-made token waits behind a link, and the login comes first.
  await expect(page.getByRole("link", { name: "GitHub's new token page" })).toHaveCount(0);
  await page.getByRole("button", { name: "Log in with GitHub" }).click();
  await expect(page.getByText("WXYZ-1234")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open GitHub's page" })).toHaveAttribute(
    "href",
    "https://github.com/login/device",
  );
  await expect(page.getByRole("status").filter({ hasText: "Eva waits for GitHub" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Log in with GitHub" })).toBeDisabled();
  // The page asks again after the lost answer, and keeps the code meanwhile.
  await expect.poll(() => finishes).toBe(2);
  await expect(page.getByText("WXYZ-1234")).toBeVisible();
  allow();
  await expect(page.getByRole("status").filter({ hasText: "Logged in to GitHub" })).toBeVisible();
  await expect(page.getByText("WXYZ-1234")).toHaveCount(0);
  expect(finishes).toBe(2);
  await page.getByRole("button", { name: "Paste a token instead" }).click();
  await expect(page.getByRole("link", { name: "GitHub's new token page" })).toBeVisible();
});

test("Settings: a GitHub token without the agents' login needs the person (#244)", async ({ page }) => {
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string }[] };
    const progress = setup.progress.map((step) =>
      step.key === "github"
        ? {
            ...step,
            state: "missing",
            detail: "The token is saved, but your agents cannot push their work yet. Press Log in with GitHub again.",
          }
        : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  await logIn(page);
  await openSettings(page, "Connections");
  const card = page.getByRole("region", { name: "GitHub", exact: true });
  await expect(card.getByText("Needs you", { exact: true })).toBeVisible();
  // The step page hides the step detail of a step to do, so the card says what to do.
  await expect(card).toContainText("Your agents cannot push their work yet. Press Log in with GitHub.");
  await expect(card).toContainText("The agents use it to push their work");
});

test("Settings: a GitHub login that fails says why, and the button works again", async ({ page }) => {
  await page.route("**/api/github/login", (route) =>
    route.fulfill({ json: { code: "WXYZ-1234", url: "https://github.com/login/device" } }),
  );
  await page.route("**/api/github/login/finish", (route) =>
    route.fulfill({ status: 409, json: { error: "The GitHub login code expired.", code: "github_failed" } }),
  );
  await logIn(page);
  await openSettings(page, "Connections");
  await page.getByRole("button", { name: "Log in with GitHub" }).click();
  await expect(page.getByText("The GitHub login code expired.")).toBeVisible();
  await expect(page.getByText("WXYZ-1234")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Log in with GitHub" })).toBeEnabled();
});

test("Settings: a vault step that cannot list the repositories leads to the GitHub step", async ({ page }) => {
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string }[] };
    const progress = setup.progress.map((step) =>
      step.key === "vault" ? { ...step, state: "missing", detail: "No vault yet." } : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  await page.route("**/api/settings", async (route) => {
    const response = await route.fetch();
    const settings = (await response.json()) as { secretsSet: Record<string, boolean> };
    await route.fulfill({ response, json: { ...settings, secretsSet: { ...settings.secretsSet, githubToken: true } } });
  });
  await page.route("**/api/vault/repositories", (route) =>
    route.fulfill({
      status: 409,
      json: { error: "GitHub refused the request (HTTP 401): Bad credentials", code: "github_failed" },
    }),
  );
  await logIn(page);
  await openSettings(page, "Setup");
  await page
    .getByRole("region", { name: "Progress list" })
    .getByRole("button", { name: /Step \d+ Your vault/ })
    .click();
  await expect(page.getByText("Bad credentials")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await page.getByRole("button", { name: "Open the GitHub step" }).click();
  await expect(page.getByRole("region", { name: "GitHub", exact: true }).first()).toBeVisible();
});

test("Settings: Update to a version lists each version in a row, warns on a major one, and installs it", async ({
  page,
}) => {
  const status = {
    kind: "executable",
    frequency: "daily",
    install: "minor",
    phase: "idle",
    current: "0.2.0",
    latest: "1.0.0",
    available: true,
    target: "0.3.0",
    heldBack: "1.0.0",
    releases: [
      {
        version: "1.0.0",
        notes: "",
        level: "major",
        summary: "Breaking changes:\n• feat!: rename the keys (1.0.0)\n\nNew features:\n• feat: voice notes (0.3.0)",
        headline: "Rename the keys.",
        // The browser uses the time zone of the test machine, so the day is the 12th or the 13th.
        publishedAt: "2025-10-12T12:00:00Z",
      },
      {
        version: "0.3.0",
        notes: "",
        level: "minor",
        summary: "New features:\n• feat: voice notes (0.3.0)",
        headline: "Voice notes.",
        publishedAt: null,
      },
    ],
    lastCheckAt: null,
    lastError: null,
    failedStep: null,
    failingSince: null,
  };
  const installs: unknown[] = [];
  await page.route("**/api/update/check", async (route) => {
    await route.fulfill({ json: status });
  });
  await page.route("**/api/update", async (route) => {
    if (route.request().method() === "POST") installs.push(route.request().postDataJSON());
    await route.fulfill({ json: status });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Eva updates" });
  await expect(card.getByText("1.0.0 is held back by the update policy (minor)")).toBeVisible();
  // A version waits, so EVE looks surprised.
  await expect(card.locator(".mk.e-surprise")).toHaveCount(1);
  await card.getByRole("button", { name: "Update to a version…" }).click();
  const dialog = page.getByRole("dialog", { name: "Update to a version" });
  await expect(dialog).toBeVisible();
  // The dialog listens for Escape from the same React step that moves the focus into it.
  await expect(dialog.getByRole("radio", { checked: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  // Focus goes back to the button that opened the dialog.
  await expect(card.getByRole("button", { name: "Update to a version…" })).toBeFocused();
  await card.getByRole("button", { name: "Update to a version…" }).click();
  const versions = dialog.getByRole("radiogroup", { name: "Version" });
  await expect(versions.getByRole("radio")).toHaveCount(2);
  // Focus starts on the picked version.
  await expect(versions.getByRole("radio", { checked: true })).toBeFocused();
  await expect(versions).toContainText("v1.0.0");
  await expect(versions).toContainText(/1[23] Oct 2025/);
  await expect(versions).toContainText("Rename the keys.");
  await expect(versions).toContainText("Voice notes.");
  await expect(dialog.locator(".version-row.installed")).toContainText("v0.2.0");
  await expect(dialog.locator(".version-row.installed")).toContainText("Installed");
  await expect(versions.getByText("New", { exact: true })).toHaveCount(2);
  await expect(dialog.getByRole("alert")).toContainText("It can break things");
  await dialog.getByText("Every change up to v1.0.0").click();
  await expect(dialog.getByText("feat!: rename the keys (1.0.0)")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "See v1.0.0 on GitHub" })).toHaveAttribute(
    "href",
    "https://github.com/guplem/eva/releases/tag/v1.0.0",
  );
  await expect(dialog).toContainText("Your chats stay as they are.");
  if (test.info().project.name === "phone") {
    // A phone shows the dialog as a bottom sheet, with its buttons at full width.
    const box = await dialog.boundingBox();
    expect(Math.abs((box?.y ?? 0) + (box?.height ?? 0) - (page.viewportSize()?.height ?? 0))).toBeLessThanOrEqual(1);
    const heights = await dialog
      .locator("button, summary, a")
      .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(36);
  }
  // The arrow keys move the pick, as in any radio group.
  await versions.getByRole("radio", { checked: true }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(versions.getByRole("radio", { checked: true })).toHaveValue("0.3.0");
  await versions.getByRole("radio", { name: /v1\.0\.0/ }).check();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await versions.getByRole("radio", { name: /v0\.3\.0/ }).check();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Update to v0.3.0 and restart" }).click();
  await expect.poll(() => installs).toEqual([{ version: "0.3.0" }]);
  await expect(dialog).toHaveCount(0);
});

test("Settings: the Versions card names a newer Eva, and its Update button opens the version dialog", async ({
  page,
}) => {
  const status = {
    kind: "executable",
    frequency: "daily",
    install: "minor",
    phase: "idle",
    current: "0.2.0",
    latest: "0.3.0",
    available: true,
    target: "0.3.0",
    heldBack: null,
    releases: [
      {
        version: "0.3.0",
        notes: "",
        level: "minor",
        summary: "New features:\n• feat: voice notes (0.3.0)",
        headline: "Voice notes.",
        publishedAt: null,
      },
    ],
    lastCheckAt: null,
    lastError: null,
    failedStep: null,
    failingSince: null,
  };
  await page.route("**/api/update/check", async (route) => {
    await route.fulfill({ json: status });
  });
  await page.route("**/api/update", async (route) => {
    await route.fulfill({ json: status });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Versions" });
  await expect(card).toContainText("(0.3.0 available)");
  const update = card.getByRole("button", { name: "Update" }).first();
  await update.click();
  const dialog = page.getByRole("dialog", { name: "Update to a version" });
  await expect(dialog.getByRole("radio", { name: /v0\.3\.0/ })).toBeChecked();
  // The dialog listens for Escape from the same React step that moves the focus into it.
  await expect(dialog.getByRole("radio", { name: /v0\.3\.0/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  // Focus goes back to the button that opened the dialog.
  await expect(update).toBeFocused();
});

test("Settings: the Versions card looks for a newer Eva when it opens, as for each tool", async ({ page }) => {
  // The automatic check is off, so Eva has never looked.
  const unchecked = {
    kind: "executable",
    frequency: "off",
    install: "minor",
    phase: "idle",
    current: null,
    latest: null,
    available: false,
    target: null,
    heldBack: null,
    releases: [],
    lastCheckAt: null,
    lastError: null,
    failedStep: null,
    failingSince: null,
  };
  const checked = {
    ...unchecked,
    current: "0.2.0",
    latest: "0.3.0",
    available: true,
    target: "0.3.0",
    releases: [
      { version: "0.3.0", notes: "", level: "minor", summary: "", headline: "Voice notes.", publishedAt: null },
    ],
    lastCheckAt: "2026-10-22T10:00:00Z",
  };
  const checks: unknown[] = [];
  await page.route("**/api/update/check", async (route) => {
    checks.push(route.request().postDataJSON());
    await route.fulfill({ json: checked });
  });
  await page.route("**/api/update", async (route) => {
    await route.fulfill({ json: unchecked });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  await expect(page.getByRole("region", { name: "Versions" })).toContainText("(0.3.0 available)");
  // A recent check answers at once, so each page open does not ask GitHub.
  expect(checks).toEqual([{ ifStale: true }]);
});

test("Settings: the changelog lists each release with its own changes", async ({ page }) => {
  await page.route("**/api/update/changelog", async (route) => {
    await route.fulfill({
      json: [
        {
          version: "0.3.0",
          publishedAt: null,
          sections: [
            { title: "New features", changes: [{ text: "Voice notes", pullRequest: 7 }] },
            { title: "Fixes and other changes", changes: [{ text: "A typo", pullRequest: null }] },
          ],
          installed: false,
        },
        { version: "0.2.0", publishedAt: null, sections: [], installed: true },
      ],
    });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  // The Versions card above grows when its list comes, and pushes Changelog down. When that happens between
  // the press and the release, the browser sends no click. Update all shows after the last answer, when two
  // or more tools can update, as in the demo.
  await expect(
    page.getByRole("region", { name: "Versions" }).getByRole("button", { name: "Update all" }),
  ).toBeVisible();
  const card = page.getByRole("region", { name: "Eva updates" });
  await card.getByRole("button", { name: "Changelog" }).click();
  const dialog = page.getByRole("dialog", { name: "Changelog" });
  await expect(dialog).toContainText("v0.3.0");
  // Every change shows at once, with no toggle to open (#1214).
  await expect(dialog.getByRole("region", { name: "New features in v0.3.0" })).toContainText("Voice notes #7");
  await expect(dialog.getByRole("region", { name: "Fixes and other changes in v0.3.0" })).toContainText("A typo");
  await expect(dialog.getByText(/Every change in/)).toHaveCount(0);
  const installedRow = dialog.locator(".version-row", { hasText: "v0.2.0" });
  await expect(installedRow).toContainText("Installed");
  await expect(installedRow).toContainText("No listed changes.");
  await expect(dialog.getByRole("link", { name: "v0.3.0" })).toHaveAttribute(
    "href",
    "https://github.com/guplem/eva/releases/tag/v0.3.0",
  );
  // A tap on a change, not only on the version, opens the release page.
  await page.context().route("https://github.com/**", (route) => route.fulfill({ body: "release" }));
  const releaseTab = page.waitForEvent("popup");
  // The link lies over the changes. A click on the row waits until the sheet stops, and its link may take the click.
  const row = dialog.locator(".version-row", { hasText: "v0.3.0" });
  // On a phone the sheet slides in. Boxes read while it moves put the click on the dialog, not the row.
  await restingBottom(dialog);
  const rowBox = await row.boundingBox();
  const changeBox = await row.getByText("A typo").boundingBox();
  if (rowBox === null || changeBox === null) throw new Error("The release row is not on the screen.");
  await row.click({
    position: { x: changeBox.x - rowBox.x + 4, y: changeBox.y - rowBox.y + changeBox.height / 2 },
  });
  expect((await releaseTab).url()).toBe("https://github.com/guplem/eva/releases/tag/v0.3.0");
  await (await releaseTab).close();
  // The pull request number sits above the row link, so it opens that pull request.
  const pullRequestTab = page.waitForEvent("popup");
  await dialog.getByRole("link", { name: "Pull request #7, in a new tab" }).click();
  expect((await pullRequestTab).url()).toBe("https://github.com/guplem/eva/pull/7");
  await (await pullRequestTab).close();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Changelog" })).toBeFocused();
});

test("Settings: the changelog says why it cannot read the releases", async ({ page }) => {
  await page.route("**/api/update/changelog", async (route) => {
    await route.fulfill({
      status: 502,
      json: { error: "GitHub answered 403 for the list of releases.", code: "update_failed" },
    });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  await page.getByRole("region", { name: "Eva updates" }).getByRole("button", { name: "Changelog" }).click();
  await expect(page.getByRole("dialog", { name: "Changelog" }).getByRole("status")).toContainText(
    "GitHub answered 403 for the list of releases.",
  );
});

test("Settings: the update choices are chips, and the major update policy shows a warning", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "Updates");
  const policy = page.getByRole("group", { name: "Eva installs by herself" });
  await expect(page.getByText("With this choice, Eva installs it by herself.")).toHaveCount(0);
  await policy.getByRole("button", { name: "Every release, even major ones" }).click();
  await expect(page.getByRole("region", { name: "Eva updates" }).getByRole("alert")).toContainText("A major update");
  await expect(policy.getByRole("button", { name: "Every release, even major ones" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByText("With this choice, Eva installs it by herself.")).toBeVisible();
  await policy.getByRole("button", { name: "Fixes and new features" }).click();
  await expect(page.getByText("With this choice, Eva installs it by herself.")).toHaveCount(0);
  const frequency = page.getByRole("group", { name: "Install updates automatically" });
  await expect(frequency.getByRole("button")).toHaveCount(4);
});

test("Settings: Check and install waits until the new Eva answers, not the old one", async ({ page }) => {
  const base = {
    kind: "executable",
    frequency: "daily",
    install: "minor",
    current: "0.1.0",
    latest: "0.2.0",
    target: "0.2.0",
    heldBack: null,
    releases: [],
    available: true,
    lastCheckAt: null,
    lastError: null,
    failedStep: null,
    failingSince: null,
  };
  let restarting = false;
  let readsWhileRestarting = 0;
  await page.route("**/api/update", async (route) => {
    if (route.request().method() === "POST") {
      restarting = true;
      await route.fulfill({ json: { ...base, phase: "restarting" } });
      return;
    }
    if (restarting) readsWhileRestarting += 1;
    // The old Eva answers twice more while a chat ends, then the new one answers.
    const old = restarting && readsWhileRestarting <= 2;
    await route.fulfill({ json: { ...base, phase: old ? "restarting" : "idle", available: !restarting } });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  await page.getByRole("button", { name: "Check and install" }).click();
  await expect(page.getByText("Eva restarts with 0.2.0 when no chat runs…")).toBeVisible();
  // The progress bar says the wait, so the status callout does not repeat it.
  await expect(page.getByRole("region", { name: "Eva updates" }).locator(".callout")).toHaveCount(0);
  await expect(page.getByText("Eva restarted with the new version.")).toBeVisible({ timeout: 20_000 });
  expect(readsWhileRestarting).toBe(3);
  // The install worked, so EVE looks happy.
  await expect(page.getByRole("region", { name: "Eva updates" }).locator(".mk.e-joy")).toHaveCount(1);
});

test("Settings: an install shows a bar that fills with the download", async ({ page }) => {
  const base = {
    kind: "executable",
    frequency: "daily",
    install: "minor",
    current: "0.1.0",
    latest: "0.2.0",
    target: "0.2.0",
    heldBack: null,
    releases: [],
    available: true,
    lastCheckAt: null,
    lastError: null,
    failedStep: null,
    failingSince: null,
    download: null,
  };
  let installing = false;
  let finish = (): void => undefined;
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route("**/api/update", async (route) => {
    if (route.request().method() === "POST") {
      installing = true;
      // The request ends only after the download, as in Eva.
      await finished;
      installing = false;
      await route.fulfill({ json: { ...base, phase: "idle", current: "0.2.0", available: false } });
      return;
    }
    await route.fulfill({
      json: installing
        ? { ...base, phase: "updating", download: { receivedBytes: 42, totalBytes: 100 } }
        : { ...base, phase: "idle" },
    });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Eva updates" });
  await card.getByRole("button", { name: "Check and install" }).click();
  const bar = card.getByRole("progressbar", { name: "Installing 0.2.0…" });
  await expect(bar).toHaveAttribute("aria-valuenow", "42");
  await expect(card.getByText("42%", { exact: true })).toBeVisible();
  // The bar shows the share, so the status callout does not repeat it.
  await expect(card.locator(".callout")).toHaveCount(0);
  finish();
  await expect(card.getByRole("progressbar")).toHaveCount(0);
  await expect(card.locator(".callout")).toHaveText("Updates: 0.2.0 is the latest; checks daily");
});

test("Settings: an install goes on when a proxy drops the request", async ({ page }) => {
  const base = {
    kind: "executable",
    frequency: "daily",
    install: "minor",
    current: "0.1.0",
    latest: "0.2.0",
    target: "0.2.0",
    heldBack: null,
    releases: [],
    available: true,
    lastCheckAt: null,
    lastError: null,
    failedStep: null,
    failingSince: null,
    download: null,
  };
  let reads = 0;
  let posted = false;
  await page.route("**/api/update", async (route) => {
    if (route.request().method() === "POST") {
      posted = true;
      // `tailscale serve` gave up on the long request. The download goes on.
      await route.fulfill({ status: 502, body: "Bad Gateway" });
      return;
    }
    if (!posted) {
      await route.fulfill({ json: { ...base, phase: "idle" } });
      return;
    }
    reads += 1;
    // The download goes on for a moment, then the new Eva answers. Two loops read, so the
    // page may never see "restarting": the new version alone must say that the install worked.
    await route.fulfill({
      json:
        reads <= 2 ? { ...base, phase: "updating" } : { ...base, phase: "idle", current: "0.2.0", available: false },
    });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Eva updates" });
  await card.getByRole("button", { name: "Check and install" }).click();
  await expect(card.getByText("Eva restarted with the new version.")).toBeVisible({ timeout: 30_000 });
  await expect(card.getByText(/Bad Gateway/)).toHaveCount(0);
});

test("Settings: an error of Eva herself during an install shows its reason", async ({ page }) => {
  await page.route("**/api/update", async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({ status: 500, json: { error: "The release list is broken." } });
      return;
    }
    await route.fulfill({
      json: {
        kind: "executable",
        frequency: "daily",
        install: "minor",
        phase: "idle",
        current: "0.1.0",
        latest: "0.2.0",
        target: "0.2.0",
        heldBack: null,
        releases: [],
        available: true,
        lastCheckAt: null,
        lastError: null,
        failedStep: null,
        failingSince: null,
        download: null,
      },
    });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Eva updates" });
  await card.getByRole("button", { name: "Check and install" }).click();
  await expect(card.getByText("The release list is broken.")).toBeVisible();
  await expect(card.getByRole("progressbar")).toHaveCount(0);
});

test("Settings: the Versions card shows the shape of its list while it reads", async ({ page }) => {
  let answer = (): void => undefined;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/versions", async (route) => {
    await answered;
    await route.continue();
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Versions" });
  await expect(card.getByRole("status")).toHaveText("Reading the versions…");
  await expect(card.locator(".skeleton-fact").first()).toBeVisible();
  const skeletonRows = card.locator(".skeleton-fact");
  const skeletonPitch = await rowPitch(skeletonRows.nth(0), skeletonRows.nth(1));
  answer();
  await expect(card.locator("dl.facts")).toBeVisible();
  await expect(card.locator(".skeleton")).toHaveCount(0);
  // Eva and git have no button, so their rows have the plain height of a fact.
  const names = card.locator("dl.facts dt");
  expect(skeletonPitch).toBeCloseTo(await rowPitch(names.nth(0), names.nth(1)), 0);
});

/** The distance from the top of one row to the top of the next. */
async function rowPitch(first: Locator, second: Locator): Promise<number> {
  const [a, b] = await Promise.all([first.boundingBox(), second.boundingBox()]);
  if (a === null || b === null) throw new Error("A row has no box.");
  return b.y - a.y;
}

test("Settings: the Versions card installs a missing tool and shows the new version", async ({ page }) => {
  let installed = false;
  const posts: unknown[] = [];
  await page.route("**/api/versions/latest", async (route) => {
    await route.fulfill({ json: [{ program: "uv", latest: "0.9.0" }] });
  });
  await page.route("**/api/versions", async (route) => {
    const tool = (program: string, version: string | null, installable: boolean, tooOld = false): object => ({
      program,
      feature: "a test",
      version,
      installable,
      tooOld,
    });
    await route.fulfill({
      json: {
        eva: "1.0.0",
        tools: [
          tool("git", "2.50.0", false),
          tool("claude", "2.1.300", true),
          tool("uv", "0.9.0", true),
          tool("gh", installed ? "2.62.0" : "2.4.0", true, !installed),
        ],
        voiceNotes: { missing: [], on: true },
      },
    });
  });
  await page.route("**/api/tools/install", async (route) => {
    posts.push(route.request().postDataJSON());
    installed = true;
    await route.fulfill({ json: { ok: true, message: "Installed gh." } });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Versions" });
  await expect(card.getByText("2.4.0, too old")).toBeVisible();
  // git has no installer in Eva, uv is the latest, and Eva cannot tell for claude.
  await expect(card.getByRole("button")).toHaveText(["Update", "Update"]);
  await card.getByRole("button").nth(1).click();
  await expect(card.getByText("Installed gh.")).toBeVisible();
  await expect(card.getByText("2.62.0")).toBeVisible();
  expect(posts).toEqual([{ program: "gh" }]);
});

/** Versions with claude, pi and gh installed, for the tests of the latest versions. */
async function routeToolVersions(page: Page, claude: () => string): Promise<void> {
  await page.route("**/api/versions", async (route) => {
    const tool = (program: string, version: string): object => ({
      program,
      feature: "a test",
      version,
      installable: true,
      tooOld: false,
    });
    await route.fulfill({
      json: {
        eva: "1.0.0",
        tools: [tool("claude", claude()), tool("pi", "1.3.0"), tool("gh", "2.62.0")],
        voiceNotes: { missing: [], on: true },
      },
    });
  });
}

test("Settings: the Versions card shows Update only for a tool with a newer version", async ({ page }) => {
  let answer = (): void => undefined;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await routeToolVersions(page, () => "2.1.300");
  await page.route("**/api/versions/latest", async (route) => {
    await answered;
    await route.fulfill({
      json: [
        { program: "claude", latest: "2.1.300" },
        { program: "pi", latest: "1.4.0" },
        { program: "gh", latest: null },
      ],
    });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Versions" });
  // Until the latest versions answer, no Update button can start an install of a tool that is up to date.
  await expect(card.getByRole("button", { name: "Update" })).toHaveCount(3);
  for (const button of await card.getByRole("button", { name: "Update" }).all()) await expect(button).toBeDisabled();
  answer();
  await expect(card.getByText("1.3.0 (1.4.0 available)")).toBeVisible();
  // claude is the latest; Eva cannot tell for gh, so its button stays.
  await expect(card.getByRole("button")).toHaveText(["Update", "Update"]);
  await expect(card.getByRole("button").first()).toHaveClass(/primary/);
  await expect(card.getByRole("button").nth(1)).toHaveClass(/ghost/);
  await expect(page.getByRole("region", { name: "Claude Code update" })).toHaveCount(0);
});

test("Settings: Update all installs each clear update in turn, then opens the Eva version dialog", async ({ page }) => {
  const status = {
    kind: "executable",
    frequency: "daily",
    install: "minor",
    phase: "idle",
    current: "0.2.0",
    latest: "0.3.0",
    available: true,
    target: "0.3.0",
    heldBack: null,
    releases: [
      { version: "0.3.0", notes: "", level: "minor", summary: "", headline: "Voice notes.", publishedAt: null },
    ],
    lastCheckAt: null,
    lastError: null,
    failedStep: null,
    failingSince: null,
  };
  await page.route("**/api/update/check", async (route) => {
    await route.fulfill({ json: status });
  });
  await page.route("**/api/update", async (route) => {
    await route.fulfill({ json: status });
  });
  const posts: unknown[] = [];
  await page.route("**/api/versions/latest", async (route) => {
    await route.fulfill({ json: [{ program: "pi", latest: "1.4.0" }] });
  });
  await page.route("**/api/versions", async (route) => {
    const tool = (program: string, version: string, tooOld = false): object => ({
      program,
      feature: "a test",
      version,
      installable: true,
      tooOld,
    });
    await route.fulfill({
      json: {
        eva: "0.2.0",
        // Eva cannot tell whether gh is old, so Update all leaves it.
        tools: [tool("pi", "1.3.0"), tool("uv", "0.1.0", true), tool("gh", "2.62.0")],
        voiceNotes: { missing: ["ffmpeg"], on: false },
      },
    });
  });
  await page.route("**/api/tools/install", async (route) => {
    const body = route.request().postDataJSON() as { program: string };
    posts.push(body.program);
    await route.fulfill({
      json: body.program === "uv" ? { ok: false, message: "uv failed." } : { ok: true, message: "Updated pi." },
    });
  });
  await page.route("**/api/voice-notes/install", async (route) => {
    posts.push("voice notes");
    await route.fulfill({ json: { ok: true, message: "Installed voice notes." } });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Versions" });
  await card.getByRole("button", { name: "Update all" }).click();
  const dialog = page.getByRole("dialog", { name: "Update to a version" });
  await expect(dialog.getByRole("radio", { name: /v0\.3\.0/ })).toBeChecked();
  expect(posts).toEqual(["pi", "uv", "voice notes"]);
  // The note joins every result, so the failed install stays in it.
  await expect(card.getByRole("status").filter({ hasText: "uv failed." })).toContainText("Installed voice notes.");
  await expect(card.getByRole("status").filter({ hasText: "uv failed." })).toHaveClass(/warning/);
});

test("Settings: Update all opens no version dialog when Eva started her own update meanwhile", async ({ page }) => {
  const idle = {
    kind: "executable",
    frequency: "hourly",
    install: "minor",
    phase: "idle",
    current: "0.2.0",
    latest: "0.3.0",
    available: true,
    target: "0.3.0",
    heldBack: null,
    releases: [
      { version: "0.3.0", notes: "", level: "minor", summary: "", headline: "Voice notes.", publishedAt: null },
    ],
    lastCheckAt: null,
    lastError: null,
    failedStep: null,
    failingSince: null,
  };
  // The automatic update starts while the tools install.
  let installed = false;
  const status = (): object => (installed ? { ...idle, phase: "updating" } : idle);
  await page.route("**/api/update/check", async (route) => {
    await route.fulfill({ json: status() });
  });
  await page.route("**/api/update", async (route) => {
    await route.fulfill({ json: status() });
  });
  await page.route("**/api/versions/latest", async (route) => {
    await route.fulfill({ json: [{ program: "pi", latest: "1.4.0" }] });
  });
  await page.route("**/api/versions", async (route) => {
    await route.fulfill({
      json: {
        eva: "0.2.0",
        tools: [{ program: "pi", feature: "a test", version: "1.3.0", installable: true, tooOld: false }],
        voiceNotes: { missing: [], on: true },
      },
    });
  });
  await page.route("**/api/tools/install", async (route) => {
    installed = true;
    await route.fulfill({ json: { ok: true, message: "Updated pi." } });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Versions" });
  await card.getByRole("button", { name: "Update all" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Updated pi." })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Update to a version" })).toHaveCount(0);
});

test("Settings: the claude Update button runs claude update and shows its result", async ({ page }) => {
  const posts: string[] = [];
  let finished = false;
  await routeToolVersions(page, () => (finished ? "2.2.0" : "2.1.0"));
  await page.route("**/api/versions/latest", async (route) => {
    await route.fulfill({ json: [{ program: "claude", latest: "2.2.0" }] });
  });
  await page.route("**/api/update/engine", async (route) => {
    if (route.request().method() === "POST") {
      posts.push("POST");
      await route.fulfill({ json: { phase: "updating", last: null } });
      return;
    }
    const last = { outcome: "updated", before: "2.1.0", after: "2.2.0", detail: null, at: "2026-10-17T10:00:00Z" };
    await route.fulfill({ json: finished ? { phase: "idle", last } : { phase: "idle", last: null } });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Versions" });
  await expect(card.getByText("2.1.0 (2.2.0 available)")).toBeVisible();
  finished = true;
  await card.getByRole("button", { name: "Update" }).first().click();
  await expect(card.getByText("Claude Code: updated from 2.1.0 to 2.2.0; the next turn uses it")).toBeVisible({
    timeout: 10_000,
  });
  // The row reads the new version, which is the latest, so its button goes.
  await expect(card.getByText("2.2.0", { exact: true })).toBeVisible();
  expect(posts).toEqual(["POST"]);
});

test("Settings: a page opened during the engine update follows it, past a failed read", async ({ page }) => {
  let reads = 0;
  await routeToolVersions(page, () => "2.1.0");
  await page.route("**/api/update/engine", async (route) => {
    reads += 1;
    if (reads === 2) {
      await route.abort();
      return;
    }
    const last = { outcome: "up_to_date", before: "2.1.0", after: "2.1.0", detail: null, at: "2026-10-17T10:00:00Z" };
    await route.fulfill({ json: reads === 1 ? { phase: "waiting_for_idle", last: null } : { phase: "idle", last } });
  });
  await logIn(page);
  await openSettings(page, "Updates");
  const card = page.getByRole("region", { name: "Versions" });
  await expect(
    card.getByText("Claude Code: the update starts when the running chats and Eva's own update end"),
  ).toBeVisible();
  await expect(card.getByRole("button", { name: "Updating…" })).toBeDisabled();
  // No other tool installs while claude updates.
  await expect(card.getByRole("button", { name: "Update", exact: true })).toHaveCount(2);
  for (const button of await card.getByRole("button", { name: "Update", exact: true }).all())
    await expect(button).toBeDisabled();
  await expect(card.getByText("Claude Code: 2.1.0 is the latest")).toBeVisible({ timeout: 15_000 });
  await expect(card.getByRole("button").first()).toHaveText("Update");
  await expect(card.getByRole("button").first()).toBeEnabled();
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

test("a long chat follows the newest message, unless the person scrolled up", async ({ page }) => {
  await logIn(page);
  await newChat(page);
  const composer = page.getByLabel("Message").first();
  await composer.fill(Array.from({ length: 60 }, (_, line) => `line ${String(line)}`).join("\n"));
  await page.getByRole("button", { name: "Send" }).first().click();
  const answer = page.locator(".message.answer").first();
  await expect(answer).toContainText("line 59");
  await expect(answer).toBeInViewport();
  await expect(composer).toBeInViewport();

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
  await page.getByRole("button", { name: "Send" }).first().click();
  await expect(page.locator(".message.answer").nth(1)).toContainText("one more");
  expect(await branches.evaluate((element) => element.scrollTop)).toBeLessThan(nearTop);
});

test.describe("on a phone", () => {
  test.beforeEach(({ page: _page }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "These checks are for the phone size only.");
  });

  test("every button is at least 36 px tall, and a tap outside the list closes it", async ({ page }) => {
    await logIn(page);
    await openList(page);
    const sidebar = page.getByRole("navigation", { name: "Chats" });
    await expect(sidebar).toBeVisible();
    const heights = await page
      .locator("button:visible, select:visible")
      .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(36);
    // An icon button is narrow by nature, so its width needs a check too.
    const iconBox = await page.getByRole("button", { name: "Show the list" }).boundingBox();
    expect(iconBox?.width ?? 0).toBeGreaterThanOrEqual(36);
    await page.getByRole("button", { name: "Close the list" }).click({ position: { x: 360, y: 200 } });
    await expect(sidebar).toBeHidden();
  });

  test("the actions under an answer fit on one row, so each answer stays short", async ({ page }) => {
    await logIn(page);
    await newAnsweredChat(page, "Answer actions row");
    const actions = page.locator(".message.answer").first().locator(".answer-actions button");
    await expect(actions.getByText("Copy")).toBeVisible();
    const tops = await actions.evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top));
    expect(tops.length).toBeGreaterThanOrEqual(4);
    expect(new Set(tops).size).toBe(1);
  });

  test("the tab bar sits at the bottom, with a label under each icon, and needs no drawer", async ({ page }) => {
    await logIn(page);
    const tabs = page.getByRole("navigation", { name: "Main" });
    const box = await tabs.boundingBox();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBe(page.viewportSize()?.height);
    await expect(tabs.getByText("Cases", { exact: true })).toBeVisible();
    // By default the tab bar has no Settings tab. The visor is the last tab, with the label "Eva" (#566, #911).
    await expect(tabs.getByRole("button", { name: /^Settings/ })).toHaveCount(0);
    const visor = tabs.locator(".main-nav-visor");
    await expect(visor).toContainText("Eva");
    const visorBox = await visor.boundingBox();
    const casesBox = await tabs.getByRole("button", { name: "Cases" }).boundingBox();
    expect(visorBox?.x ?? 0).toBeGreaterThan(casesBox?.x ?? Infinity);
    await openSettings(page);
    await expect(page.getByRole("button", { name: "Show the list" })).toBeHidden();
    await expect(page.getByRole("region", { name: "Setup" })).toBeVisible();
    await tabs.getByRole("button", { name: projectsButton }).click();
    // With no project open, the project list is the page.
    await expect(page.getByRole("navigation", { name: "Projects" })).toBeVisible();
    // A chat of a clone has an arrow to its project, and the project page has one to the list.
    await openExampleApp(page);
    await newProjectChat(page);
    await expect(page.getByRole("navigation", { name: "Projects" })).toBeHidden();
    await page.getByRole("button", { name: "Back to the project" }).click();
    await page.getByRole("button", { name: "Back to the projects" }).click();
    await expect(page.getByRole("navigation", { name: "Projects" })).toBeVisible();
  });

  test("the home gear holds the Settings badge, and a hidden page opens with no current tab (#911)", async ({
    page,
  }) => {
    await logIn(page);
    const tabs = page.getByRole("navigation", { name: "Main" });
    // The demo has setup steps left. Settings has no tab, so the gear of the home page counts them.
    await tabs.locator(".main-nav-visor").click();
    const gear = page.locator(".home-buttons").getByRole("button", { name: /^Settings: \d+ to set up$/ });
    await expect(gear.locator(".nav-badge")).toBeVisible();
    // People has no tab by default, but its address still opens it.
    await tabs.getByRole("button", { name: projectsButton }).click();
    await page.goto("/#/people");
    await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
    await expect(tabs.getByRole("button", { name: "People" })).toHaveCount(0);
    await expect(tabs.locator('[aria-current="page"]')).toHaveCount(0);
    await page.goBack();
    await expect(tabs.getByRole("button", { name: projectsButton })).toHaveAttribute("aria-current", "page");
    expect(new URL(page.url()).hash).toBe("#/projects");
  });

  test("the tab bar takes at most four entries beside Eva's face, and spreads them over its width (#911)", async ({
    page,
  }) => {
    await logIn(page);
    const tabs = page.getByRole("navigation", { name: "Main" });
    // The section page, not the card's address: the page would scroll back to the card's top during the click.
    await page.goto("/#/settings/personalize");
    const phone = page
      .getByRole("region", { name: "Navigation", exact: true })
      .getByRole("group", { name: "On a phone" });
    // The four default tabs fill the bar: a fifth is refused, with the reason.
    const schedules = phone.getByRole("switch", { name: "Schedules" });
    await expect(schedules).toHaveAttribute("aria-disabled", "true");
    // Playwright waits for a control with aria-disabled to turn on, so the press must force it.
    await schedules.scrollIntoViewIfNeeded();
    await schedules.click({ force: true });
    await expect(phone.getByRole("status")).toContainText("at most 4 entries");
    await expect(schedules).toHaveAttribute("aria-checked", "false");
    await expect(tabs.getByRole("button", { name: "Schedules" })).toHaveCount(0);
    for (const name of ["Files", "Cases"]) await phone.getByRole("switch", { name }).click();
    await expect(tabs.locator(".nav-button")).toHaveCount(2);
    // Chats, Projects and the visor share the whole width.
    const bar = await tabs.boundingBox();
    const chats = await tabs.locator(".nav-chats").boundingBox();
    const visor = await tabs.locator(".main-nav-visor").boundingBox();
    if (bar === null || chats === null || visor === null) throw new Error("The tab bar did not show.");
    expect(chats.x - bar.x).toBeLessThan(20);
    expect(bar.x + bar.width - (visor.x + visor.width)).toBeLessThan(20);
    expect(Math.abs(chats.width - visor.width)).toBeLessThan(2);
    expect(chats.width).toBeGreaterThan(bar.width / 3 - 10);
    // Settings becomes a tab when the person chooses it, before the visor.
    await phone.getByRole("switch", { name: "Settings" }).click();
    const settings = tabs.getByRole("button", { name: /^Settings/ });
    await expect(settings).toBeVisible();
    expect((await settings.boundingBox())?.x ?? Infinity).toBeLessThan(
      (await tabs.locator(".main-nav-visor").boundingBox())?.x ?? 0,
    );
  });

  test("the arrows of the Navigation card change the order of the tabs, and a reload keeps it (#1034)", async ({
    page,
  }) => {
    await logIn(page);
    const tabs = page.getByRole("navigation", { name: "Main" });
    await page.goto("/#/settings/personalize");
    const phone = page
      .getByRole("region", { name: "Navigation", exact: true })
      .getByRole("group", { name: "On a phone" });
    const labels = tabs.locator(".nav-button .nav-label");
    await expect(labels).toHaveText(["Chats", "Files", "Projects", "Cases"]);
    // The first entry cannot move up, and the last cannot move down.
    await expect(phone.getByRole("button", { name: "Move Chats up" })).toBeDisabled();
    await expect(phone.getByRole("button", { name: "Move Cases down" })).toBeDisabled();
    await phone.getByRole("button", { name: "Move Cases up" }).click();
    await expect(labels).toHaveText(["Chats", "Files", "Cases", "Projects"]);
    // An entry that is off has no arrows.
    await expect(phone.getByRole("button", { name: "Move Schedules up" })).toHaveCount(0);
    await page.reload();
    await expect(labels).toHaveText(["Chats", "Files", "Cases", "Projects"]);
  });

  test("this browser keeps the phone choice after a reload (#911)", async ({ page }) => {
    await logIn(page);
    const tabs = page.getByRole("navigation", { name: "Main" });
    await page.goto("/#/settings/personalize");
    const phone = page
      .getByRole("region", { name: "Navigation", exact: true })
      .getByRole("group", { name: "On a phone" });
    await phone.getByRole("switch", { name: "Files" }).click();
    await phone.getByRole("switch", { name: "Settings" }).click();
    await expect(tabs.getByRole("button", { name: "Files" })).toHaveCount(0);
    await expect(tabs.getByRole("button", { name: /^Settings/ })).toBeVisible();
    await page.reload();
    await expect(tabs.getByRole("button", { name: /^Settings/ })).toBeVisible();
    await expect(tabs.getByRole("button", { name: "Files" })).toHaveCount(0);
    await expect(tabs.getByRole("button", { name: "Cases" })).toBeVisible();
    await expect(phone.getByRole("switch", { name: "Files" })).toHaveAttribute("aria-checked", "false");
    await expect(phone.getByRole("switch", { name: "Settings" })).toHaveAttribute("aria-checked", "true");
  });

  test("the tab bar spreads over its whole width with one, two, four and five tabs (#911)", async ({ page }) => {
    await logIn(page);
    const tabs = page.getByRole("navigation", { name: "Main" });
    await page.goto("/#/settings/personalize");
    const phone = page
      .getByRole("region", { name: "Navigation", exact: true })
      .getByRole("group", { name: "On a phone" });
    const toggle = async (name: string): Promise<void> => {
      await phone.getByRole("switch", { name }).click();
    };
    const expectSpread = async (count: number): Promise<void> => {
      const all = tabs.locator(".nav-button, .main-nav-visor");
      await expect(all).toHaveCount(count);
      const bar = await tabs.boundingBox();
      const boxes = await all.evaluateAll((elements) =>
        elements
          .map((element) => element.getBoundingClientRect())
          .map(({ x, width }) => ({ x, width }))
          .sort((first, second) => first.x - second.x),
      );
      const first = boxes[0];
      const last = boxes[boxes.length - 1];
      if (bar === null || first === undefined || last === undefined) throw new Error("The tab bar did not show.");
      expect(first.x - bar.x, `${count} tabs: the first starts at the left edge`).toBeLessThan(20);
      expect(bar.x + bar.width - (last.x + last.width), `${count} tabs: the last ends at the right edge`).toBeLessThan(
        20,
      );
      for (const box of boxes) expect(Math.abs(box.width - first.width), `${count} tabs: equal widths`).toBeLessThan(2);
    };
    // The default list holds four entries. Eva's face alone fills the bar first.
    for (const name of ["Chats", "Files", "Projects", "Cases"]) await toggle(name);
    await expectSpread(1);
    await toggle("Chats");
    await expectSpread(2);
    await toggle("Projects");
    await toggle("Files");
    await expectSpread(4);
    // Eva's face and four chosen entries, one of them Settings.
    await toggle("Settings");
    await expectSpread(5);
  });

  test("the Open link of a hidden Life page opens it on a phone (#911)", async ({ page }) => {
    await logIn(page);
    const tabs = page.getByRole("navigation", { name: "Main" });
    await page.goto("/#/settings/personalize");
    const phone = page
      .getByRole("region", { name: "Navigation", exact: true })
      .getByRole("group", { name: "On a phone" });
    await expect(phone.getByRole("switch", { name: "Periods" })).toHaveAttribute("aria-checked", "false");
    await phone.getByRole("link", { name: "Open Periods" }).click();
    await expect(page).toHaveURL(/#\/periods$/);
    await expect(page.getByRole("heading", { level: 1, name: "Periods" })).toBeVisible();
    await expect(tabs.getByRole("button", { name: "Periods" })).toHaveCount(0);
  });

  test("with Chats hidden, an unread chat shows on Eva's face (#911)", async ({ page }) => {
    // The init script runs before the page: the phone list has no Chats entry from the start.
    await page.addInitScript(() => {
      window.localStorage.setItem("eva.navigation", JSON.stringify({ phone: ["projects", "files", "schedules"] }));
    });
    await logIn(page);
    const tabs = page.getByRole("navigation", { name: "Main" });
    await expect(tabs.getByRole("button", { name: /^Chats/ })).toHaveCount(0);
    await clickNewChat(page);
    // A chat that answers while the person is elsewhere is unread. The API makes it with no race against the page.
    const created = await page.request.post("/api/sessions", { data: { mode: "assistant" } });
    const { id } = (await created.json()) as { id: string };
    await page.request.post(`/api/sessions/${id}/messages`, {
      data: { text: `a note about the hidden list ${id}`, id: `hidden-${id}` },
    });
    await expect(tabs.locator(".main-nav-visor")).toHaveAccessibleName(/\. \d+ unread chats?$/);
    await expect(tabs.getByRole("button", { name: /^Chats/ })).toHaveCount(0);
    // Mark it as seen, so the shared demo keeps no unread chat.
    await page.request.post(`/api/sessions/${id}/seen`, { data: { turnCount: 1 } });
  });

  test("with Chats hidden, an approval that waits shows on Eva's face (#911)", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("eva.navigation", JSON.stringify({ phone: ["projects", "files", "schedules"] }));
    });
    await page.route("**/api/approvals", (route) =>
      route.fulfill({ json: [{ requestId: "r1", sessionId: "s1", toolName: "Bash", summary: "ls" }] }),
    );
    await logIn(page);
    const tabs = page.getByRole("navigation", { name: "Main" });
    await expect(tabs.getByRole("button", { name: /^Chats/ })).toHaveCount(0);
    await expect(tabs.locator(".main-nav-visor")).toHaveAccessibleName(/^Eva: 1 approval waits for you/);
  });

  test("on Settings too, every button is at least 36 px tall and nothing is wider than the screen", async ({
    page,
  }) => {
    await logIn(page);
    await openSettings(page);
    // The side list is for a wide screen: a phone opens each section from its card, and goes back with Back.
    await expect(page.getByRole("navigation", { name: "Settings sections" })).toBeHidden();
    const pages = [
      "#/settings",
      "#/settings/setup",
      "#/settings/setup/engine",
      "#/settings/setup/remoteAccess",
      "#/settings/engines",
      "#/settings/vault",
      "#/settings/connections",
      "#/settings/access",
      "#/settings/devices",
      "#/settings/personalize",
      "#/settings/developer/design",
      "#/settings/developer",
      "#/settings/updates",
    ];
    for (const hash of pages) {
      await page.evaluate((next) => (window.location.hash = next), hash);
      await expect(page.locator(".settings-page .card").first()).toBeVisible();
      if (hash === "#/settings/updates") {
        // The versions load after the page. Each tool that Eva can install then gets a small pill with a tap margin.
        const pills = page.getByRole("region", { name: "Versions" }).locator(".fact-with-action button.small");
        await expect(pills.first()).toBeVisible();
        await expectSmallPills(pills);
      }
      const heights = await tapHeights(
        page.locator("button:visible, select:visible, .link-list a:visible, a.button-link:visible"),
      );
      expect(Math.min(...heights), hash).toBeGreaterThanOrEqual(36);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), hash).toBeLessThanOrEqual(375);
    }
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
  });

  test("a Versions row that wraps keeps the full tap target of its pill and of the pill below", async ({ page }) => {
    // A long version, such as one from a distribution, puts the Update pill of pi on a second line.
    await page.route("**/api/versions", async (route) => {
      const response = await route.fetch();
      const versions = (await response.json()) as { tools: { program: string }[] };
      const tools = versions.tools.map((tool) =>
        tool.program === "pi" ? { ...tool, version: "0.70.2-build.20261101.from.a.package", tooOld: true } : tool,
      );
      await route.fulfill({ response, json: { ...versions, tools } });
    });
    await logIn(page);
    await openSettings(page, "Updates");
    const card = page.getByRole("region", { name: "Versions" });
    const row = card.locator("dd", { hasText: "too old" });
    await expect(row).toBeVisible();
    expect((await row.boundingBox())?.height ?? 0).toBeGreaterThan(50);
    await expectSmallPills(card.locator(".fact-with-action button.small"));
  });

  test("the composer sits at the bottom of the screen, just above the tab bar", async ({ page }) => {
    await logIn(page);
    await newChat(page);
    // The whole composer card, not only its text box: the chips and the Send button sit under the text.
    const box = await page.locator(".composer-box").first().boundingBox();
    const tabs = await page.getByRole("navigation", { name: "Main" }).boundingBox();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThan((tabs?.y ?? 0) - 40);
  });
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } });
  test.beforeEach(({ page: _page }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "One run is enough.");
  });

  test("Enter starts a new line, and the Send button sends", async ({ page }) => {
    await logIn(page);
    await newChat(page);
    expect(await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches)).toBe(true);
    const composer = page.getByLabel("Message").first();
    await composer.fill("first line");
    await composer.press("Enter");
    await composer.pressSequentially("second line");
    await expect(composer).toHaveValue("first line\nsecond line");
    await expect(page.locator(".message.user")).toHaveCount(0);
    await page.getByRole("button", { name: "Send" }).first().click();
    await expect(page.locator(".message.answer").first()).toContainText("second line");
  });

  test("a box hides the browser's scrollbar and shows the pearl pill only while it scrolls (#1307)", async ({
    page,
  }) => {
    await logIn(page);
    // A box of known size, so the test does not depend on how much demo content a page holds.
    const gutter = await page.evaluate(() => {
      const box = document.createElement("div");
      box.id = "scroll-test";
      box.style.cssText = "position: fixed; left: 20px; top: 100px; width: 200px; height: 300px; overflow: auto;";
      box.innerHTML = '<div style="height: 1200px"></div>';
      document.body.append(box);
      return box.offsetWidth - box.clientWidth;
    });
    expect(gutter).toBe(0);
    const pill = page.locator(".scroll-pill");
    // A scroll that the app makes, such as a chat that follows a new answer, shows no pill.
    await page.locator("#scroll-test").evaluate((box) => {
      box.scrollTop = 100;
    });
    await page.waitForTimeout(300);
    expect(await pill.count()).toBe(0);
    await page.mouse.move(100, 250);
    await page.mouse.wheel(0, 350);
    await expect(pill).toHaveCSS("opacity", "1");
    const place = await pill.boundingBox();
    // Inside the right edge of the box, and clear of its ends.
    expect(place?.x).toBe(210);
    expect(place?.width).toBe(6);
    expect(place?.y ?? 0).toBeGreaterThan(116);
    expect((place?.y ?? 0) + (place?.height ?? 0)).toBeLessThan(384);
    await expect(pill).toHaveCSS("opacity", "0");
  });

  test("a tap on a suggested reply puts it in the box, and the keyboard stays up (#1166)", async ({ page }) => {
    await logIn(page);
    await newChat(page);
    const composer = page.getByLabel("Message").first();
    await composer.fill("a weekend plan, please");
    await page.getByRole("button", { name: "Send" }).first().click();
    const chip = page.getByRole("group", { name: "Suggested replies" }).getByRole("button", { name: "Yes, add them" });
    // A finger has no Tab key, so no chip shows one.
    await expect(chip.locator("kbd")).toBeHidden();
    // A finger needs a tall target, also on a screen wider than a phone. The chips stand alone in their row (#1172).
    expect((await chip.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(32);
    await composer.focus();
    await chip.tap();
    await expect(composer).toHaveValue("Yes, add them");
    await expect(page.locator(".message.user")).toHaveCount(1);
    await expect(composer).toBeFocused();
  });

  test("a long press on a suggested reply opens its menu, and the lift puts nothing in the box (#1360)", async ({
    page,
  }) => {
    await logIn(page);
    await newChat(page);
    const composer = page.getByLabel("Message").first();
    await composer.fill("a weekend plan, held down");
    await page.getByRole("button", { name: "Send" }).first().click();
    const chip = page.getByRole("group", { name: "Suggested replies" }).getByRole("button", { name: "Maybe later" });
    await chip.evaluate(async (element) => {
      const box = element.getBoundingClientRect();
      const init = {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        isPrimary: true,
        clientX: box.x + 10,
        clientY: box.y + 5,
      };
      element.dispatchEvent(new PointerEvent("pointerdown", init));
      await new Promise((resolve) => setTimeout(resolve, 700));
      element.dispatchEvent(new PointerEvent("pointerup", init));
      element.dispatchEvent(new MouseEvent("click", init));
    });
    const menu = page.getByRole("menu", { name: "Actions for the suggested reply" });
    await expect(menu.getByRole("menuitem")).toHaveText(["Send", "Put in the box"]);
    await expect(composer).toHaveValue("");
    await menu.getByRole("menuitem", { name: "Send" }).tap();
    await expect(page.locator(".message.user").last()).toHaveText("YouMaybe later");
  });

  test("a tap on a suggested reply with the keyboard down leaves it down (#1230)", async ({ page }) => {
    await logIn(page);
    await newChat(page);
    const composer = page.getByLabel("Message").first();
    await composer.fill("a weekend plan, no keyboard");
    await page.getByRole("button", { name: "Send" }).first().click();
    const chip = page.getByRole("group", { name: "Suggested replies" }).getByRole("button", { name: "Maybe later" });
    await composer.blur();
    await chip.tap();
    await expect(composer).toHaveValue("Maybe later");
    await expect(page.locator(".message.user")).toHaveCount(1);
    // The focus would raise the keyboard over the chat. A tap on the box raises it when the person wants to edit.
    await expect(composer).not.toBeFocused();
  });

  test("a tap on a chat suggestion with the keyboard down leaves it down (#1282)", async ({ page }) => {
    await showNoWidgets(page);
    await logIn(page);
    await newChat(page);
    const composer = page.getByLabel("Message").first();
    const card = page.getByRole("group", { name: "Suggestions" }).getByRole("button").first();
    const text = (await card.innerText()).trim();
    await composer.blur();
    await card.tap();
    await expect(composer).toHaveValue(text);
    // The focus would raise the keyboard and move the page. A tap on the box raises it when the person wants to edit.
    await expect(composer).not.toBeFocused();
    await expect(page.locator(".message.user")).toHaveCount(0);
  });

  test("a tap on a chat suggestion with the keyboard up keeps it up (#1282)", async ({ page }) => {
    await showNoWidgets(page);
    await logIn(page);
    await newChat(page);
    const composer = page.getByLabel("Message").first();
    const card = page.getByRole("group", { name: "Suggestions" }).getByRole("button").first();
    const text = (await card.innerText()).trim();
    await composer.focus();
    await card.tap();
    await expect(composer).toHaveValue(text);
    await expect(composer).toBeFocused();
  });

  test("the suggested replies are small, and they stay above 24 px for a finger (#1172)", async ({ page }) => {
    await logIn(page);
    await newChat(page);
    const composer = page.getByLabel("Message").first();
    await composer.fill("a weekend plan in little chips");
    await page.getByRole("button", { name: "Send" }).first().click();
    const chip = page.getByRole("group", { name: "Suggested replies" }).getByRole("button", { name: "Maybe later" });
    await expect(chip).toBeVisible();
    // Smaller than the 14 px text of the message box.
    expect(await chip.evaluate((element) => parseFloat(getComputedStyle(element).fontSize))).toBeLessThan(14);
    // WCAG 2.2 AA asks for 24 px. The chips stand alone in their row, so no other target is close.
    const height = (await chip.boundingBox())?.height ?? 0;
    expect(height).toBeLessThanOrEqual(32);
    expect(height).toBeGreaterThanOrEqual(24);
  });

  test("a chat that opens leaves the message box without the focus, so the keyboard stays down", async ({ page }) => {
    await logIn(page);
    await newChat(page);
    await expect(page.getByLabel("Message").first()).toBeEnabled();
    await expect(page.getByLabel("Message").first()).not.toBeFocused();
  });

  test("the tab bar hides while the keyboard is up, and comes back when it closes, also with the focus kept (#1272)", async ({
    page,
  }) => {
    await logIn(page);
    await newChat(page);
    const tabs = page.getByRole("navigation", { name: "Main" });
    const composer = page.getByLabel("Message").first();
    await expect(tabs).toBeVisible();
    // A keyboard makes the visible part of the page lower. Playwright has no keyboard, so a lower view stands in for it.
    await composer.focus();
    await page.setViewportSize({ width: 375, height: 450 });
    await expect(tabs).toBeHidden();
    // The keyboard's own button and Back close it, and the focus stays in the box.
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(composer).toBeFocused();
    await expect(tabs).toBeVisible();
    await page.setViewportSize({ width: 375, height: 450 });
    await expect(tabs).toBeHidden();
    await composer.blur();
    await expect(tabs).toBeVisible();
  });

  test("a focused text field with no keyboard keeps the tab bar (#1272)", async ({ page }) => {
    await logIn(page);
    await newChat(page);
    await page.getByLabel("Message").first().focus();
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  });

  test("a split screen that makes the window lower keeps the tab bar while the person types (#1272)", async ({
    page,
  }) => {
    await logIn(page);
    await newChat(page);
    const tabs = page.getByRole("navigation", { name: "Main" });
    await page.setViewportSize({ width: 375, height: 450 });
    // The resize event comes at the next frame. A focus before it would look like a keyboard that opens (#1275).
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    await page.getByLabel("Message").first().focus();
    await expect(tabs).toBeVisible();
  });

  test("an Android keyboard makes the page lower, so the message box and Send show over it (#1272)", async ({
    page,
  }) => {
    await logIn(page);
    await newChat(page);
    // By default, Android Chrome makes only the visible part lower, and the keyboard covers the foot of the page.
    // Playwright cannot show that resize, so the viewport tag is the check.
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
      "content",
      /interactive-widget=resizes-content/,
    );
  });
});

test("a narrow window on a computer keeps its tab bar while the person types", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  await logIn(page);
  await newChat(page);
  await page.getByLabel("Message").first().focus();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("Project details: change, clear and save the fields, then the whole AGENTS.md", async ({ page }) => {
  const run = test.info().project.name;
  await logIn(page);
  await openProjects(page);
  await showEveryStatus(page);
  await page.getByRole("button", { name: new RegExp(`Draft ${run}`) }).click();
  await page.getByRole("button", { name: "Details", exact: true }).click();
  await expect(page.getByRole("heading", { name: `Draft ${run} · Details` })).toBeVisible();
  await expect(page.getByText("Created May 1, 2025, 08:00")).toBeVisible();
  // The page uses the cards of Settings and Repository setup, so it looks like them.
  await expect(page.getByRole("region", { name: "Details" })).toHaveClass(/\bcard\b/);
  await expect(page.getByRole("region", { name: "Whole file" })).toHaveClass(/\bcard\b/);

  await page.getByLabel("Title").fill(`Renamed ${run}`);
  await page.getByLabel("Project status").selectOption("active");
  await page.getByRole("checkbox", { name: /In use/ }).check();
  await page.getByLabel("Add a tag").fill("ideas");
  await page.getByRole("button", { name: "Add the tag" }).click();
  await page.getByLabel("Add a repository").fill("https://github.com/example-owner/draft");
  const saveDetails = page.getByRole("button", { name: "Save details" });
  await saveDetails.click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  // The button itself confirms the save with a check, then goes back to its label.
  await expect(saveDetails).toHaveClass(/\bdone\b/);
  await expect(saveDetails.getByText("Saved", { exact: true })).toBeVisible();
  await expect(saveDetails).not.toHaveClass(/\bdone\b/, { timeout: 5000 });
  const file = page.getByLabel("AGENTS.md");
  // The migration wrote the new list of statuses, and the In use box writes its key after the status (#859).
  await expect(file).toHaveValue(/status: active # active, paused or closed\nin-use: true\n/);
  await expect(file).toHaveValue(/# Renamed/);

  if (run === "phone") {
    const heights = await page
      .locator("main button:visible, main select:visible, main input:visible")
      .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(36);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  }

  // The whole file waits while the form has a change, so a save cannot drop that change.
  await page.getByLabel("Title").fill(`Renamed ${run} again`);
  await expect(page.getByRole("button", { name: "Save the file" })).toBeDisabled();
  await expect(page.getByLabel("AGENTS.md")).toBeDisabled();
  await page.getByLabel("Title").fill(`Renamed ${run}`);
  await expect(page.getByRole("button", { name: "Save the file" })).toBeEnabled();

  await page.getByRole("button", { name: "Remove the tag ideas" }).click();
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  await expect(file).not.toHaveValue(/ideas/);

  // The whole file waits while the form has a change, and the form waits for the whole file.
  await file.fill(`${await file.inputValue()}\nDraft line.\n`);
  await expect(page.getByRole("button", { name: "Save details" })).toBeDisabled();
  // Load again would replace the change, so it asks first.
  await page.getByRole("button", { name: "Load again" }).click();
  await page
    .getByRole("dialog", { name: "Unsaved changes" })
    .getByRole("button", { name: "Discard and load again" })
    .click();
  await expect(file).not.toHaveValue(/Draft line/);

  // Another device saves meanwhile: this page's save is refused, and says so.
  const projectId = `2025-05-01-0800-${run}-draft`;
  await page.evaluate(async (id) => {
    const path = `/api/projects/${id}/file`;
    const { text, version } = (await (await fetch(path)).json()) as { text: string; version: string };
    await fetch(path, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version, text: `${text}\nFrom another device.\n` }),
    });
  }, projectId);
  await page.getByLabel("Title").fill(`Clash ${run}`);
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByRole("alert")).toContainText("The file changed since you opened it");
  await page.getByRole("button", { name: "Load again" }).click();
  await page
    .getByRole("dialog", { name: "Unsaved changes" })
    .getByRole("button", { name: "Discard and load again" })
    .click();
  await expect(file).toHaveValue(/From another device/);
  await expect(page.getByLabel("Title")).toHaveValue(`Renamed ${run}`);

  await file.fill(`${await file.inputValue()}\nMore notes.\n`);
  await page.getByRole("button", { name: "Save the file" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  // Back goes to the project page; on a phone, the list is one more step back.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  if (run === "phone") await page.getByRole("button", { name: "Back to the projects" }).click();
  await expect(page.getByRole("button", { name: new RegExp(`Renamed ${run}`) })).toBeVisible();
});

test("a page with unsaved changes asks to save or discard them before the person leaves", async ({ page }) => {
  const run = test.info().project.name;
  const dialog = page.getByRole("dialog", { name: "Unsaved changes" });
  const mainNav = page.getByRole("navigation", { name: "Main" });
  await logIn(page);
  await openExampleApp(page);
  await page.getByRole("button", { name: "Details", exact: true }).click();
  const title = page.getByLabel("Title");
  const details = /#\/projects\/2025-03-02-1015-example-app\/details$/;
  await expect(page).toHaveURL(details);
  await title.fill(`Unsaved ${run}`);
  await title.blur();

  // Back inside the page asks, and Stay keeps the change.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Stay" }).click();
  await expect(dialog).toBeHidden();
  await expect(title).toHaveValue(`Unsaved ${run}`);

  // The browser's back button asks too, and the address stays until the answer. Stay gives the focus back.
  await title.focus();
  await page.goBack();
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(details);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(title).toHaveValue(`Unsaved ${run}`);
  await expect(title).toBeFocused();
  await title.blur();

  // The main navigation asks too. Stay keeps one history entry for the page.
  await mainNav.getByRole("button", { name: /^Files/ }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Stay" }).click();
  await expect(page).toHaveURL(details);
  // So Back asks again, and Discard goes to the page before, with no save.
  await page.goBack();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Discard and leave" }).click();
  await expect(page).not.toHaveURL(details);
  await openExampleApp(page);
  await page.getByRole("button", { name: "Details", exact: true }).click();
  await expect(page.getByLabel("Title")).toHaveValue("Example app");

  // Save saves first, then leaves.
  await openSettings(page, "AI engines");
  const model = page.getByLabel("Smart model in pi");
  await model.fill("openai/e2e-model");
  await model.blur();
  // A search hides the section but keeps its typed values.
  await page.getByLabel("Search settings").fill("model");
  await page.getByLabel("Search settings").fill("");
  await expect(model).toHaveValue("openai/e2e-model");
  await mainNav.getByRole("button", { name: /^Files/ }).click();
  await dialog.getByRole("button", { name: "Save and leave" }).click();
  await expect(page).toHaveURL(/#\/files$/);
  await openSettings(page, "AI engines");
  await expect(model).toHaveValue("openai/e2e-model");
  await model.fill("");
  await page.getByRole("button", { name: "Save the models" }).click();
  await expect(page.getByRole("button", { name: "Save the models" })).toBeDisabled();
});

test("a dialog with typed text asks before it closes, and a create offers no save", async ({ page }) => {
  const question = page.getByRole("dialog", { name: "Unsaved changes" });
  await logIn(page);
  await openProjects(page);
  await page.getByRole("button", { name: "New project" }).click();
  const sheet = page.getByRole("dialog", { name: "New project" });
  await sheet.getByLabel("Name").fill("Half typed");

  // Create would make the project, so the question offers only Discard and Stay.
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toBeVisible();
  await expect(question.getByRole("heading")).toHaveText("Discard your changes?");
  await expect(question.getByRole("button", { name: /^Save/ })).toHaveCount(0);
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(sheet.getByLabel("Name")).toHaveValue("Half typed");

  // The back button closes the dialog first, so it asks about the dialog. Stay keeps it for the next Back.
  await page.goBack();
  await expect(question.getByRole("button", { name: "Discard and close" })).toBeVisible();
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(sheet.getByLabel("Name")).toHaveValue("Half typed");
  await page.goBack();
  await expect(question.getByRole("button", { name: "Discard and close" })).toBeVisible();
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(sheet.getByLabel("Name")).toHaveValue("Half typed");

  // Escape asks too, and closes only the question on top.
  await sheet.getByLabel("Name").press("Escape");
  await expect(question).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await sheet.getByLabel("Name").press("Escape");
  await question.getByRole("button", { name: "Discard and close" }).click();
  await expect(sheet).toHaveCount(0);

  // An empty form closes at once.
  await page.getByRole("button", { name: "New project" }).click();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(question).toHaveCount(0);
});

test("Settings: Google sets up from the page, with a pasted login and a Test", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "Connections");
  await openGoogleSteps(page);
  await expect(page.getByRole("link", { name: "Google Calendar API" })).toBeVisible();
  for (const [label, value] of [
    ["Google client id", "123456789012-clientid.apps.googleusercontent.com"],
    ["Google client secret", "GOCSPX-e2e-client-secret-value"],
  ] as const) {
    await page.getByLabel(label, { exact: true }).fill(value);
    await page.getByRole("button", { name: `Save the ${label}` }).click();
    await expect(page.getByText(`A ${label} is saved.`)).toBeVisible();
  }
  await page.getByRole("button", { name: "Start the Google login" }).click();
  const consent = (await page.getByRole("link", { name: "Open Google's page" }).getAttribute("href")) ?? "";
  // The fake Google allows at once: the browser lands on the address that does not load.
  const state = new URL(consent).searchParams.get("state") ?? "";
  await page
    .getByLabel("The address after the Google login")
    .fill(`http://127.0.0.1/eva-google-login?state=${state}&code=e2e-code&scope=openid`);
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Logged in to Google as person@example.com." }),
  ).toBeVisible();
  // A done login hides its steps: the card shows the account instead.
  await expect(page.getByRole("group", { name: "Google login" })).toContainText("person@example.com");
  const googleRow = page.locator(".check-row", { hasText: "Test Google" });
  await googleRow.getByRole("button", { name: "Test" }).click();
  await expect(googleRow.getByRole("img", { name: "Passed" })).toBeVisible();
  await expect(googleRow).toContainText("Eva can read Calendar, Drive, Contacts and Tasks of person@example.com.");
});

/** An earlier test may leave a Google login, which hides the setup steps behind Log in again. */
async function openGoogleSteps(page: Page): Promise<void> {
  await expect(page.locator(".check-row", { hasText: "Test Google" })).toBeVisible();
  const again = page.getByRole("group", { name: "Google login" }).getByRole("button", { name: "Log in again" });
  if (await again.isVisible()) await again.click();
}

test("Settings: Google access takes a preset, or a level for each service", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "Connections");
  await openGoogleSteps(page);
  const access = page.getByRole("combobox", { name: /^Google access/ });
  await expect(access).toHaveValue("read");
  await expect(page.getByRole("combobox", { name: /^Contacts/ })).toHaveCount(0);
  await access.selectOption("custom");
  const contacts = page.getByRole("combobox", { name: /^Contacts/ });
  await expect(contacts).toHaveValue("readonly");
  // Gmail is off in the demo, so it has no select.
  await expect(page.getByRole("combobox", { name: /^Gmail/ })).toHaveCount(0);
  await contacts.selectOption("full");
  await expect(page.getByRole("status").filter({ hasText: "Log in to Google again" })).toBeVisible();
  await page.reload();
  await openGoogleSteps(page);
  // The levels match no preset, so the page shows "Custom" after a reload too.
  await expect(access).toHaveValue("custom");
  await expect(contacts).toHaveValue("full");
  await access.selectOption("lists");
  await expect(page.getByRole("combobox", { name: /^Contacts/ })).toHaveCount(0);
  // The next tests log in with read-only access.
  await access.selectOption("read");
  await expect(access).toHaveValue("read");
});

// Emoji and symbol marks look different on each system and ignore the theme colours (#164).
const symbolMark = /[\p{Extended_Pictographic}\u2190-\u21ff\u2300-\u23ff\u2460-\u27bf\u2b00-\u2bff]/u;

async function expectNoSymbolMarks(page: Page): Promise<void> {
  expect(await page.locator("body").innerText()).not.toMatch(symbolMark);
}

test("each page shows line icons, never an emoji or a symbol mark", async ({ page }) => {
  await logIn(page);
  await openList(page);
  await expect(page.getByRole("button", { name: "Cases" }).locator("svg.icon")).toBeVisible();
  await expectNoSymbolMarks(page);
  await openSchedules(page);
  // Like Projects, the Schedules page names its list, not the page.
  await expect(
    page.getByRole("navigation", { name: "Schedules" }).getByRole("heading", { name: "Schedules" }),
  ).toBeVisible();
  await expectNoSymbolMarks(page);
  await page.getByRole("button", { name: projectsButton }).click();
  await expect(page.getByRole("button", { name: projectsButton })).toHaveAttribute("aria-current", "page");
  await expectNoSymbolMarks(page);
  await openSettings(page, "Setup");
  await expect(page.getByRole("region", { name: "Progress list" })).toBeVisible();
  await expectNoSymbolMarks(page);
  await openSettings(page, "Vault and sync");
  const vaultRow = page.locator(".check-row", { hasText: "Vault repository" });
  await vaultRow.getByRole("button", { name: "Test" }).click();
  await expect(vaultRow.getByRole("img", { name: "Passed" })).toBeVisible();
  await expectNoSymbolMarks(page);
});

test("device login: an open page shows a new device's code, and Allow answers it", async ({ page }) => {
  const answers: unknown[] = [];
  const sockets = await routeEvents(page);
  // The demo server has no Tailscale, so the browser plays the server's side of the request.
  await page.route("**/api/devices/requests", (route) =>
    route.fulfill({
      json: [{ id: "request-3", code: "R4WZ", account: "owner@example.com", expiresAt: "2099-01-01T00:00:00.000Z" }],
    }),
  );
  await page.route("**/api/devices/requests/request-3", async (route) => {
    answers.push(route.request().postDataJSON());
    // The server tells every page that the request settled before it answers this page.
    sockets.at(-1)?.send(JSON.stringify({ kind: "device_login_settled", id: "request-3", answer: "allow" }));
    // Give the page time to handle the event: the notice must stay, with its buttons off.
    await page.waitForTimeout(300);
    await expect(
      page.getByRole("dialog", { name: "New device" }).getByRole("button", { name: "Allow" }),
    ).toBeDisabled();
    await route.fulfill({ status: 204 });
  });
  await logIn(page);
  const dialog = page.getByRole("dialog", { name: "New device" });
  await expect(dialog).toContainText("A new device wants to get in. Allow it?");
  await expect(dialog).toContainText("R4WZ");
  await dialog.getByRole("button", { name: "Allow" }).click();
  // EVE shows her delighted face a moment, then the notice closes.
  await expect(dialog).toContainText("Allowed. The new device opens Eva now.");
  await expect(dialog).toHaveCount(0);
  expect(answers).toEqual([{ answer: "allow" }]);
});

test("Settings: the Devices page lists each computer, marks the hub, and links the guide (#925)", async ({ page }) => {
  await page.route("**/api/computers", (route) =>
    route.fulfill({
      json: [
        { name: "server", role: "hub", version: "1.3.0", current: false },
        { name: "laptop", role: "satellite", version: "1.4.0", current: true },
      ],
    }),
  );
  await logIn(page);
  await openSettings(page, "Devices");
  const rows = page.getByRole("list", { name: "Computers" }).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Runs Telegram and the schedules · Eva 1.3.0");
  await expect(rows.nth(0).locator(".pill", { hasText: "Hub" })).toBeVisible();
  await expect(rows.nth(1)).toContainText("This one");
  await page.getByRole("link", { name: "Help on Computers: Several computers" }).click();
  await expect(page.getByRole("heading", { name: "Several computers" })).toBeVisible();
});

test("Settings: an old link to the Access page opens the card at its new place (#925)", async ({ page }) => {
  await page.route("**/api/computers", (route) => route.fulfill({ status: 500, json: { error: "Disk broke." } }));
  await logIn(page);
  await page.evaluate(() => (window.location.hash = "#/settings/access/devices"));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Devices");
  await expect(
    page.getByRole("list", { name: "Browsers" }).or(page.getByText("No device has logged in")),
  ).toBeVisible();
  // A failed read says so, and never waits for ever.
  await expect(page.getByRole("region", { name: "Computers" })).toContainText("Eva could not read the computers");
  await page.evaluate(() => (window.location.hash = "#/settings/access/location"));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Personalize");
  await expect(page.getByRole("region", { name: "Your location" })).toBeVisible();
});

test("Settings: the Status card says where the person is, with the details, and opens the location card (#1251)", async ({
  page,
}) => {
  const at = new Date(Date.now() - 12 * 60_000).toISOString();
  const place = { latitude: 40.41678, longitude: -3.70379, accuracy: 20, source: "telegram", at };
  await page.route("**/api/location", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { place, isHub: true, nearHome: true } })
      : route.fallback(),
  );
  await logIn(page);
  // The location is a state of Eva, so the home page no longer shows it.
  await page.evaluate(() => (window.location.hash = "#/home"));
  await expect(page.locator(".day-panel .day-greeting")).toBeVisible();
  await expect(page.locator(".day-panel .day-greeting")).not.toContainText("At home");

  await openSettings(page);
  const card = page.getByRole("region", { name: "Status" });
  const location = card.getByRole("term").filter({ hasText: "Location" }).locator("+ dd");
  await expect(location).toContainText("At home. From Telegram, 12 minutes ago, within 20 m.");
  await expect(card.getByRole("term").filter({ hasText: "Coordinates" }).locator("+ dd")).toHaveText(
    "40.4168, -3.7038",
  );
  await location.getByRole("button", { name: "How to share" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Personalize");
  await expect(page.getByRole("region", { name: "Your location" })).toBeVisible();
});

test("Settings: the Version row of the Status card opens the Eva updates card (#1295)", async ({ page }) => {
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...status, update: { available: true, target: "99.0.0" } } });
  });
  await logIn(page);
  await openSettings(page);
  const card = page.getByRole("region", { name: "Status" });
  const version = card.getByRole("term").filter({ hasText: "Version" }).locator("+ dd");
  await expect(version).toContainText("99.0.0 waits to install");
  await version.getByRole("button", { name: "Install" }).click();
  await expect(page).toHaveURL(/#\/settings\/updates\/eva-updates$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Updates");
  // A status read can still be in the route when the page closes.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Settings: the Status card names the home place when no phone sent a location (#1251)", async ({ page }) => {
  const place = { latitude: 40.4, longitude: -3.7, accuracy: null, source: "home", at: null };
  await page.route("**/api/location", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { place, isHub: true, nearHome: null } })
      : route.fallback(),
  );
  await logIn(page);
  await openSettings(page);
  const card = page.getByRole("region", { name: "Status" });
  await expect(card.getByRole("term").filter({ hasText: "Location" }).locator("+ dd")).toContainText(
    "Home place of Life/About me.md.",
  );
});

test("Settings: a first location that fails ends the wait and says why (issue 1072)", async ({ page }) => {
  await page.addInitScript(() => {
    const holder = window as unknown as { findsPoint?: boolean; askedWith?: PositionOptions | undefined };
    navigator.geolocation.getCurrentPosition = (found, failed, options) => {
      holder.askedWith = options;
      if (holder.findsPoint === true) {
        found({ coords: { latitude: 1, longitude: 2, accuracy: 10 }, timestamp: Date.now() } as GeolocationPosition);
      } else
        failed?.({ code: 3, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError);
    };
  });
  await page.route("**/api/location", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 500, json: { error: "Disk broke." } })
      : route.fallback(),
  );
  await logIn(page);
  await page.evaluate(() => (window.location.hash = "#/settings/access/location"));
  const card = page.getByRole("region", { name: "Your location" });
  const send = card.getByRole("button", { name: "Send this device's location while Eva is open" });

  await send.click();
  await expect(page.getByRole("status").filter({ hasText: "could not find its location" })).toBeVisible();
  await expect(card.getByText("Waiting for the first location")).toHaveCount(0);
  // A browser that never answers still ends the wait.
  expect(await page.evaluate(() => (window as unknown as { askedWith: PositionOptions }).askedWith.timeout)).toBe(
    60_000,
  );

  await card.getByRole("button", { name: "Stop sending from this device" }).click();
  await page.evaluate(() => ((window as unknown as { findsPoint: boolean }).findsPoint = true));
  await send.click();
  await expect(page.getByRole("status").filter({ hasText: "Disk broke." })).toBeVisible();
  await expect(card.getByText("Waiting for the first location")).toHaveCount(0);
  await card.getByRole("button", { name: "Stop sending from this device" }).click();
});

test("Settings: a later location that fails shows no notice, since nobody waits for it", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const holder = window as unknown as { fails?: boolean; asked?: number };
    navigator.geolocation.getCurrentPosition = (found, failed) => {
      holder.asked = (holder.asked ?? 0) + 1;
      if (holder.fails === true)
        failed?.({ code: 2, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError);
      else found({ coords: { latitude: 1, longitude: 2, accuracy: 10 }, timestamp: Date.now() } as GeolocationPosition);
    };
  });
  await page.route("**/api/location", (route) =>
    route.request().method() === "POST" ? route.fulfill({ status: 204 }) : route.fallback(),
  );
  await logIn(page);
  await page.evaluate(() => (window.location.hash = "#/settings/access/location"));
  const card = page.getByRole("region", { name: "Your location" });
  await card.getByRole("button", { name: "Send this device's location while Eva is open" }).click();
  await expect(card.getByRole("button", { name: "Stop sending from this device" })).toBeVisible();
  await expect(card.getByText("Waiting for the first location")).toHaveCount(0);
  const asked = (): Promise<number> => page.evaluate(() => (window as unknown as { asked: number }).asked);
  const before = await asked();

  // The next try comes 15 minutes later, while the person only reads the page.
  await page.evaluate(() => ((window as unknown as { fails: boolean }).fails = true));
  await page.clock.fastForward("16:00");
  await expect.poll(asked).toBeGreaterThan(before);
  // A notice can show a moment after the failed try, so one look is not enough.
  for (let look = 0; look < 15; look += 1) {
    expect(await page.getByText("could not find its location").count()).toBe(0);
    await page.waitForTimeout(100);
  }
  await card.getByRole("button", { name: "Stop sending from this device" }).click();
});

test("Settings: the device list names each device from its browser, marks this device, and Remove logs out another one", async ({
  page,
}) => {
  let devices = [
    {
      id: "aaaaaaaaaaaaaaaa",
      label:
        "owner@example.com, Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0",
      createdAt: "2026-10-17T10:00:00.000Z",
      current: false,
    },
    {
      id: "bbbbbbbbbbbbbbbb",
      label: "owner@example.com, a laptop",
      createdAt: "2026-10-17T11:00:00.000Z",
      current: true,
    },
  ];
  const removed: string[] = [];
  await page.route("**/api/devices", (route) => route.fulfill({ json: devices }));
  await page.route("**/api/devices/aaaaaaaaaaaaaaaa", async (route) => {
    removed.push(route.request().method());
    devices = devices.filter((device) => device.id !== "aaaaaaaaaaaaaaaa");
    await route.fulfill({ status: 204 });
  });
  await logIn(page);
  await openSettings(page, "Devices");
  const list = page.getByRole("list", { name: "Browsers" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  const other = list.getByRole("listitem").first();
  await expect(other).toContainText("Windows computer");
  await expect(other).toContainText("Chrome · owner@example.com · allowed");
  await expect(other.getByRole("button", { name: /^Remove Windows computer/ })).toBeVisible();
  await expect(list.getByRole("listitem").nth(1)).toContainText("This one");
  await expect(
    list
      .getByRole("listitem")
      .nth(1)
      .getByRole("button", { name: /Remove/ }),
  ).toHaveCount(0);
  page.once("dialog", (dialog) => void dialog.accept());
  await list.getByRole("listitem").first().getByRole("button", { name: "Remove" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  expect(removed).toEqual(["DELETE"]);
});

test("a page whose login ended shows the login view when its socket drops", async ({ page }) => {
  let events: WebSocketRoute | null = null;
  let ended = false;
  await page.routeWebSocket("**/api/events*", (route) => {
    // A removed device can never open the socket again.
    if (ended) {
      void route.close();
      return;
    }
    route.connectToServer();
    events = route;
  });
  await logIn(page);
  await expect.poll(() => events !== null).toBe(true);
  // Another device removed this one: the server closes the socket, and each call gets 401.
  ended = true;
  await page.route("**/api/sessions", (route) =>
    route.fulfill({ status: 401, json: { error: "A valid token is required." } }),
  );
  await (events as WebSocketRoute | null)?.close();
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
});

test("device login: a failed Allow never says Allowed, and shows why", async ({ page }) => {
  await page.route("**/api/devices/requests", (route) =>
    route.fulfill({
      json: [{ id: "request-5", code: "W2PX", account: "owner@example.com", expiresAt: "2099-01-01T00:00:00.000Z" }],
    }),
  );
  await page.route("**/api/devices/requests/request-5", (route) =>
    route.fulfill({ status: 404, json: { error: "That request expired." } }),
  );
  await logIn(page);
  const dialog = page.getByRole("dialog", { name: "New device" });
  await dialog.getByRole("button", { name: "Allow" }).click();
  await expect(page.getByRole("alert")).toContainText("That request expired.");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Allowed. The new device opens Eva now.")).toHaveCount(0);
});

test("device login: Deny answers the new device, and the notice closes at once", async ({ page }) => {
  const answers: unknown[] = [];
  await page.route("**/api/devices/requests", (route) =>
    route.fulfill({
      json: [{ id: "request-4", code: "T7KM", account: "owner@example.com", expiresAt: "2099-01-01T00:00:00.000Z" }],
    }),
  );
  await page.route("**/api/devices/requests/request-4", async (route) => {
    answers.push(route.request().postDataJSON());
    await route.fulfill({ status: 204 });
  });
  await logIn(page);
  const dialog = page.getByRole("dialog", { name: "New device" });
  await expect(dialog).toContainText("T7KM");
  if (test.info().project.name === "phone") {
    // A phone shows the notice as a bottom sheet, with buttons a finger can hit.
    expect(await restingBottom(dialog)).toBeCloseTo(page.viewportSize()?.height ?? 0, 0);
    const deny = await dialog.getByRole("button", { name: "Deny" }).boundingBox();
    expect(deny?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await dialog.getByRole("button", { name: "Deny" }).click();
  await expect(dialog).toHaveCount(0);
  expect(answers).toEqual([{ answer: "deny" }]);
});

test("Settings: Claude Code logs in from the page, with a pasted code", async ({ page }) => {
  const codes: string[] = [];
  let refuse = true;
  let answer: () => void = () => undefined;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/engines/claude-code/login", (route) =>
    route.fulfill({ json: { url: "https://claude.com/cai/oauth/authorize?code=true&state=e2e-state" } }),
  );
  await page.route("**/api/engines/claude-code/login/finish", async (route) => {
    codes.push((route.request().postDataJSON() as { code: string }).code);
    if (refuse) {
      refuse = false;
      await route.fulfill({
        status: 409,
        json: {
          error: 'Claude did not accept the code. Press "Start the login" to try again.',
          code: "claude_login_failed",
        },
      });
      return;
    }
    // The real login takes seconds, and the page shows that it works meanwhile.
    await answered;
    await route.fulfill({ json: { restartNeeded: true } });
  });
  await logIn(page);
  await openSettings(page, "AI engines");
  // Each step has its own button: Claude's page waits for the link of step 1.
  await expect(page.getByRole("button", { name: "Open Claude's page" })).toBeDisabled();
  await page.getByRole("button", { name: "Start the login" }).click();
  await expect(page.getByRole("link", { name: "Open Claude's page" })).toHaveAttribute(
    "href",
    "https://claude.com/cai/oauth/authorize?code=true&state=e2e-state",
  );
  await expect(page.getByRole("button", { name: "Start again" })).toBeVisible();
  const code = page.getByLabel("The code from Claude's page");
  await code.fill("wrong-code");
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Claude did not accept the code." })).toBeVisible();
  // The refused code ended the login, so its link goes, and a new login starts.
  await expect(page.getByRole("link", { name: "Open Claude's page" })).toBeHidden();
  await page.getByRole("button", { name: "Start the login" }).click();
  await expect(page.getByRole("link", { name: "Open Claude's page" })).toBeVisible();
  await code.fill("two words");
  await expect(page.getByRole("button", { name: "Finish" })).toBeDisabled();
  await code.fill("e2e-code#e2e-state");
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("button", { name: "Checking the code…" })).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: "waits for the token" })).toBeVisible();
  answer();
  await expect(page.getByRole("status").filter({ hasText: "Logged in to Claude." })).toBeVisible();
  expect(codes).toEqual(["wrong-code", "e2e-code#e2e-state"]);
  // The token stays the way that needs a terminal, one tap away.
  await page.getByRole("button", { name: "Get a token in a terminal instead" }).click();
  await expect(page.getByText("claude setup-token").first()).toBeVisible();
});

test("Settings: Claude Code takes a provider from a preset, and uses it with its key (#1215)", async ({ page }) => {
  await logIn(page);
  try {
    await openSettings(page, "AI engines");
    const card = page.getByRole("region", { name: "Claude Code with another provider" });
    await card.getByRole("button", { name: "DeepSeek" }).click();
    await expect(card.getByLabel("Web address")).toHaveValue("https://api.deepseek.com/anthropic");
    await expect(card.getByLabel("Fast model")).toHaveValue("deepseek-flash");
    // Other empties the fields for the person's own provider.
    await card.getByRole("button", { name: "Other" }).click();
    await expect(card.getByLabel("Web address")).toHaveValue("");
    await card.getByRole("button", { name: "DeepSeek" }).click();
    // A half provider would send the key to Anthropic, so the page does not save it.
    await card.getByLabel("Smart model").fill("");
    await expect(card.getByRole("button", { name: "Save the provider", exact: true })).toBeDisabled();
    await card.getByRole("button", { name: "DeepSeek" }).click();
    await card.getByRole("button", { name: "Save the provider", exact: true }).click();
    await expect(card.getByText("The provider has no key yet")).toBeVisible();
    await card.getByLabel("provider API key", { exact: true }).fill("sk-example-provider-key");
    await card.getByRole("button", { name: "Save the provider API key" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Press Restart Eva" }).first()).toBeVisible();
    await expect(card.getByText("Claude Code uses the provider at https://api.deepseek.com/anthropic")).toBeVisible();
    // The Claude Code card says that its login waits.
    await expect(
      page.getByRole("region", { name: "Claude Code", exact: true }).getByText("not this login"),
    ).toBeVisible();
  } finally {
    // The demo server is shared: leave no provider for the next test, also after a failure.
    await page.request.delete("/api/secrets/claudeProviderKey");
    await page.request.put("/api/settings", { data: { engines: { claudeCode: { provider: null } } } });
  }
});

test("Settings: pi logs in from the page with an API key, and the key goes only to pi (#811)", async ({ page }) => {
  const answers: string[] = [];
  let loggedIn = false;
  const waiting = {
    status: "waiting",
    provider: "openrouter",
    link: null,
    question: { message: "Enter OpenRouter API key", kind: "secret", placeholder: "", choices: [] },
    progress: null,
    error: null,
  };
  await page.route("**/api/engines/pi/providers", (route) =>
    route.fulfill({
      json: [{ id: "openrouter", name: "OpenRouter", methods: ["api_key"], subscription: false, loggedIn }],
    }),
  );
  await page.route("**/api/engines/pi/login", (route) =>
    route.fulfill({
      json: route.request().method() === "POST" ? waiting : { ...waiting, status: "idle", question: null },
    }),
  );
  // The demo has no pi program: the setup state says that the page installed one.
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...setup, installedEngines: ["pi"] } });
  });
  await page.route("**/api/engines/pi/models", (route) =>
    route.fulfill({ json: loggedIn ? [{ id: "openrouter/z/model", name: "Z Model", provider: "openrouter" }] : [] }),
  );
  await page.route("**/api/engines/pi/login/answer", async (route) => {
    answers.push((route.request().postDataJSON() as { text: string }).text);
    loggedIn = true;
    await route.fulfill({ json: { ...waiting, status: "done", question: null } });
  });
  await logIn(page);
  await openSettings(page, "AI engines");
  const card = page.getByRole("region", { name: "pi" });
  await card.getByRole("button", { name: "Log in", exact: true }).click();
  const key = card.getByLabel("Enter OpenRouter API key");
  await expect(key).toHaveAttribute("type", "password");
  await key.fill("pasted-key");
  await card.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("status").filter({ hasText: "pi is logged in to OpenRouter." })).toBeVisible();
  await expect(card.getByText("pi is logged in to OpenRouter.")).toBeVisible();
  expect(answers).toEqual(["pasted-key"]);
  // The tier fields suggest the models of the new login (#817).
  await expect(page.locator('#pi-model-choices option[value="openrouter/z/model"]')).toHaveCount(1);
});

test("Settings: a done Claude Code login shows as logged in, and logs out after a warning", async ({ page }) => {
  let saved = true;
  await page.route("**/api/settings", async (route) => {
    const response = await route.fetch();
    const settings = (await response.json()) as { secretsSet: Record<string, boolean> };
    await route.fulfill({
      response,
      json: { ...settings, secretsSet: { ...settings.secretsSet, claudeOauthToken: saved } },
    });
  });
  const removed: string[] = [];
  await page.route("**/api/secrets/claudeOauthToken", async (route) => {
    removed.push(route.request().method());
    saved = false;
    await route.fulfill({ json: { restartNeeded: true } });
  });
  await logIn(page);
  await openSettings(page, "AI engines");
  const loggedIn = page.getByRole("group", { name: "Claude Code login" });
  await expect(loggedIn).toContainText("You are logged in to Claude Code.");
  await expect(page.getByRole("button", { name: "Start the login" })).toHaveCount(0);
  await expect(page.locator(".check-row", { hasText: "Test the Claude Code token" })).toBeVisible();
  await loggedIn.getByRole("button", { name: "Log in again" }).click();
  await expect(page.getByRole("button", { name: "Start the login" })).toBeVisible();
  await page.getByRole("button", { name: "Keep the current login" }).click();
  await loggedIn.getByRole("button", { name: "Log out of Claude Code" }).click();
  const question = page.getByRole("dialog", { name: "Log out of Claude Code" });
  await expect(question).toContainText("Chats with Claude Code stop until you log in again.");
  await question.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Logged out of Claude Code." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start the login" })).toBeVisible();
  expect(removed).toEqual(["DELETE"]);
});

test("Settings: a saved GitHub token whose last test failed keeps the login steps", async ({ page }) => {
  await page.route("**/api/settings", async (route) => {
    const response = await route.fetch();
    const settings = (await response.json()) as { secretsSet: Record<string, boolean> };
    await route.fulfill({ response, json: { ...settings, secretsSet: { ...settings.secretsSet, githubToken: true } } });
  });
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string; state: string; lastCheck: unknown }[] };
    const progress = setup.progress.map((step) =>
      step.key === "github"
        ? { ...step, state: "done", lastCheck: { ok: false, detail: "Bad credentials.", at: "2026-01-01T00:00:00Z" } }
        : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  await logIn(page);
  await openSettings(page, "Connections");
  const card = page.getByRole("region", { name: "GitHub", exact: true });
  // A revoked token is no done login: the fix is a new login, so its button stays in sight.
  await expect(card).toContainText("The last test of the GitHub token failed.");
  await expect(card.getByRole("button", { name: "Log in with GitHub" })).toBeVisible();
  await expect(card.getByRole("group", { name: "GitHub login" })).toHaveCount(0);
});

test("Settings: a Google login shows its account, and logs out after a warning", async ({ page }) => {
  let email: string | null = "person@example.com";
  await page.route("**/api/settings", async (route) => {
    const response = await route.fetch();
    const settings = (await response.json()) as { config: { google: Record<string, unknown> } };
    await route.fulfill({
      response,
      json: { ...settings, config: { ...settings.config, google: { ...settings.config.google, email } } },
    });
  });
  const logOuts: string[] = [];
  await page.route("**/api/google/login", async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    logOuts.push("DELETE");
    email = null;
    await route.fulfill({ json: { restartNeeded: true } });
  });
  await logIn(page);
  await openSettings(page, "Connections");
  const card = page.getByRole("region", { name: "Google", exact: true });
  const loggedIn = card.getByRole("group", { name: "Google login" });
  await expect(loggedIn).toContainText("You are logged in to Google as person@example.com.");
  // The setup steps wait behind Log in again, which also holds the access choice.
  await expect(card.getByRole("button", { name: "Start the Google login" })).toHaveCount(0);
  await loggedIn.getByRole("button", { name: "Log in again" }).click();
  await expect(card.getByRole("button", { name: "Start the Google login" })).toBeVisible();
  await expect(card.getByLabel("Google access")).toBeVisible();
  await card.getByRole("button", { name: "Keep the current login" }).click();
  await loggedIn.getByRole("button", { name: "Log out of Google" }).click();
  const question = page.getByRole("dialog", { name: "Log out of Google" });
  await expect(question).toContainText("The OAuth client stays");
  await question.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Logged out of Google." })).toBeVisible();
  await expect(card.getByRole("button", { name: "Start the Google login" })).toBeVisible();
  expect(logOuts).toEqual(["DELETE"]);
});

test("Settings: a paired Telegram bot shows as connected, and disconnects after a warning", async ({ page }) => {
  let saved = true;
  await page.route("**/api/settings", async (route) => {
    const response = await route.fetch();
    const settings = (await response.json()) as { secretsSet: Record<string, boolean> };
    await route.fulfill({
      response,
      json: { ...settings, secretsSet: { ...settings.secretsSet, telegramBotToken: saved } },
    });
  });
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string }[] };
    const progress = setup.progress.map((step) => (step.key === "telegram" ? { ...step, state: "done" } : step));
    await route.fulfill({ response, json: { ...setup, progress, telegram: { paired: true, pairingCode: null } } });
  });
  await page.route("**/api/secrets/telegramBotToken", async (route) => {
    saved = false;
    await route.fulfill({ json: { restartNeeded: false } });
  });
  await logIn(page);
  await openSettings(page, "Connections");
  const card = page.getByRole("region", { name: "Telegram", exact: true });
  const connected = card.getByRole("group", { name: "Telegram login" });
  await expect(connected).toContainText("Your Telegram bot is paired with your chat.");
  await expect(card.getByLabel("Telegram bot token", { exact: true })).toHaveCount(0);
  await connected.getByRole("button", { name: "Set up again" }).click();
  await expect(card.getByLabel("Telegram bot token", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Keep the current bot" }).click();
  await connected.getByRole("button", { name: "Disconnect Telegram" }).click();
  const question = page.getByRole("dialog", { name: "Disconnect Telegram" });
  await expect(question).toContainText("Your bot stops answering");
  await question.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Disconnected Telegram." })).toBeVisible();
  await expect(card.getByLabel("Telegram bot token", { exact: true })).toBeVisible();
});

test("Setup: a person who does not use Telegram skips its step, which stays in the list and the search (#920, #930)", async ({
  page,
}) => {
  // The demo server is shared, so the page saves the choice to a fake, not to the demo config.
  let dismissed = false;
  const patches: unknown[] = [];
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    const patch = route.request().postDataJSON() as { telegram: { setupDismissed: boolean } };
    patches.push(patch);
    dismissed = patch.telegram.setupDismissed;
    await route.fulfill({ json: { saved: true, restartNeeded: false } });
  });
  await page.route("**/api/settings/setup", async (route) => {
    const response = await route.fetch();
    const setup = (await response.json()) as { progress: { key: string }[] };
    const progress = setup.progress.map((step) =>
      step.key === "telegram" && dismissed
        ? { ...step, state: "optional", skipped: true, detail: "Skipped: you do not use Telegram." }
        : step,
    );
    await route.fulfill({ response, json: { ...setup, progress } });
  });
  await logIn(page);
  await page.goto("/#/settings/setup");
  const list = page.getByRole("region", { name: "Progress list" });
  const ring = list.getByRole("img", { name: /steps done$/ });
  const before = (await ring.getAttribute("aria-label")) ?? "";
  await expect(list.getByRole("button", { name: /Telegram/ })).toBeVisible();
  await page.goto("/#/settings/setup/telegram");
  await page.getByRole("button", { name: "I do not use Telegram" }).click();
  await expect(page).toHaveURL(/#\/settings\/setup$/);
  const row = list.getByRole("button", { name: /Telegram/ });
  await expect(row).toContainText("Skipped");
  // The skipped step still counts in the total, so the ring keeps its size.
  await expect(ring).toHaveAttribute("aria-label", before);
  expect(patches).toEqual([{ telegram: { setupDismissed: true } }]);
  // The search result leads to the step, not to "This setup step does not exist".
  await page.getByRole("searchbox", { name: /Search settings/ }).fill("telegram");
  await page.getByRole("button", { name: "Connect Telegram Setup" }).click();
  await expect(page.getByRole("region", { name: "Telegram" }).first()).toBeVisible();
  await expect(page.getByText("This setup step does not exist.")).toHaveCount(0);
  await page.getByRole("button", { name: "Do not skip this step" }).click();
  expect(patches).toEqual([{ telegram: { setupDismissed: true } }, { telegram: { setupDismissed: false } }]);
  await openSettings(page, "Connections");
  await expect(page.getByRole("region", { name: "Telegram", exact: true })).toBeVisible();
});

/** Opens the "More actions" menu of the open folder, in the header, and picks an item. */
async function chooseFolderAction(page: Page, item: string): Promise<void> {
  await page.locator(".files-header").getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menu", { name: "Folder actions" }).getByRole("menuitem", { name: item, exact: true }).click();
}

/** Opens the "More actions" menu of the open file and picks an item. */
async function chooseFileAction(page: Page, item: string): Promise<void> {
  await page
    .getByRole("region", { name: /^File (text|preview)$/ })
    .getByRole("button", { name: "More actions" })
    .click();
  await page.getByRole("menu", { name: "File actions" }).getByRole("menuitem", { name: item, exact: true }).click();
}

/** The Formatted / Raw control in the bar of the open file (#1393). */
function fileViews(page: Page): Locator {
  return page.getByRole("region", { name: "File text" }).getByRole("group", { name: "File view" });
}

/** Picks the Formatted or the Raw view of the open file (#1393). */
async function chooseFileView(page: Page, view: "Formatted" | "Raw"): Promise<void> {
  await fileViews(page).getByRole("button", { name: view, exact: true }).click();
}

test("Files: folders open, a Markdown file shows formatted or raw, and Back returns to the last folder (issue 253)", async ({
  page,
}) => {
  await logIn(page);
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const list = (name: string): Locator => page.getByRole("list", { name: `Contents of ${name}` });
  await list("Vault").getByRole("link", { name: "Projects" }).click();
  await list("Projects").getByRole("link", { name: "Example app" }).click();
  await list("2025-03-02-1015-example-app")
    .getByRole("link", { name: /AGENTS/ })
    .click();
  const file = page.getByRole("region", { name: "File text" });
  await expect(file.getByRole("heading", { name: "Example app" })).toBeVisible();
  // Formatted is the default view (#1393).
  await expect(fileViews(page).getByRole("button", { name: "Formatted" })).toHaveAttribute("aria-pressed", "true");
  await chooseFileView(page, "Raw");
  await expect(fileViews(page).getByRole("button", { name: "Raw" })).toHaveAttribute("aria-pressed", "true");
  await expect(file.getByRole("heading", { name: "Example app" })).toHaveCount(0);
  // The raw view colours the whole source, the front matter too.
  await expect(file.locator(".raw-heading")).toHaveText("# Example app\n");
  await expect(file.locator(".raw-heading .raw-marker")).toHaveText("# ");
  await expect(file.locator(".raw-front-matter").filter({ hasText: "status: active" })).toHaveCount(1);
  // The address holds the path, so a reload keeps the file and Back goes up a folder.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "AGENTS.md" })).toBeVisible();
  // Each time a file opens, it shows formatted again.
  await expect(file.getByRole("heading", { name: "Example app" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
  await page.getByRole("navigation", { name: "Folder path" }).getByRole("link", { name: "Vault" }).click();
  await expect(list("Vault").getByRole("link", { name: ".eva" })).toBeVisible();
  await expect(list("Vault").getByRole("link", { name: ".git", exact: true })).toHaveCount(0);
});

test("Files: a right click on a row copies its real name, its vault path or its path on this computer", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn(page);
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const list = (name: string): Locator => page.getByRole("list", { name: `Contents of ${name}` });
  await list("Vault").getByRole("link", { name: "Projects" }).click();
  const row = list("Projects").getByRole("link", { name: "Example app" });
  const copied = (): Promise<string> => page.evaluate(() => navigator.clipboard.readText());

  await rightClickInView(row);
  await page.getByRole("menuitem", { name: "Copy name" }).click();
  // The row shows a smart name. The copy is the name on disk.
  expect(await copied()).toBe("2025-03-02-1015-example-app");
  await expect(page.getByText("Copied.")).toBeVisible();

  await rightClickInView(row);
  await page.getByRole("menuitem", { name: "Copy path in the vault" }).click();
  expect(await copied()).toBe("Projects/2025-03-02-1015-example-app");

  await rightClickInView(row);
  await page.getByRole("menuitem", { name: "Copy full path on this computer" }).click();
  expect(await copied()).toMatch(/[\\/]Projects[\\/]2025-03-02-1015-example-app$/);
  // The right click opens no page.
  await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
});

test("Files: the person makes a folder and a file, duplicates the file and deletes both from the menus (#1117)", async ({
  page,
}, testInfo) => {
  const box = `${testInfo.project.name}-box`;
  await logIn(page);
  await page.goto("/#/files/Notes");
  await chooseFolderAction(page, "New folder");
  const folderDialog = page.getByRole("dialog", { name: "New folder" });
  await folderDialog.getByRole("textbox", { name: "Name" }).fill(box);
  await folderDialog.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(new RegExp(`#/files/Notes/${box}$`));
  await expect(page.getByText("This folder is empty.")).toBeVisible();

  // A right click on the empty part of a folder makes a new file there.
  await rightClickInView(page.getByText("This folder is empty."));
  await page
    .getByRole("menu", { name: `Actions for ${box}` })
    .getByRole("menuitem", { name: "New file" })
    .click();
  const fileDialog = page.getByRole("dialog", { name: "New file" });
  await fileDialog.getByRole("textbox", { name: "Name" }).fill("idea.md");
  await fileDialog.getByRole("button", { name: "Save" }).click();
  // The new file opens in the editor, so the person types at once.
  const file = page.getByRole("region", { name: "File text" });
  const editor = file.getByRole("textbox", { name: `Text of Notes/${box}/idea.md` });
  await editor.fill("# Idea\n");
  await file.getByRole("button", { name: "Save" }).click();
  await expect(file.getByRole("heading", { name: "Idea" })).toBeVisible();

  await page.goto(`/#/files/Notes/${box}`);
  const list = page.getByRole("list", { name: `Contents of ${box}` });
  await rightClickInView(list.getByRole("link", { name: /^idea/ }));
  await page.getByRole("menu", { name: "Actions for idea.md" }).getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(list.getByRole("link", { name: /idea copy/ })).toBeVisible();

  page.once("dialog", (question) => {
    expect(question.message()).toContain("Delete idea copy.md?");
    void question.accept();
  });
  await rightClickInView(list.getByRole("link", { name: /idea copy/ }));
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(list.getByRole("link", { name: /idea copy/ })).toHaveCount(0);

  // A delete of the open folder goes up to its folder.
  page.once("dialog", (question) => void question.accept());
  await chooseFolderAction(page, "Delete");
  await expect(page).toHaveURL(/#\/files\/Notes$/);
  await expect(page.getByRole("list", { name: "Contents of Notes" }).getByRole("link", { name: box })).toHaveCount(0);
});

/** Only a device's own login decrypts, so the browser logs in as a device, with a login link. */
async function logInAsDevice(page: Page): Promise<void> {
  const link = (await (
    await page.request.post("/api/devices/link", { headers: { authorization: `Bearer ${token}` }, data: {} })
  ).json()) as { secret: string };
  expect((await page.request.post("/api/login/link", { data: { secret: link.secret } })).ok()).toBe(true);
}

test("Settings: a vault with no password asks for it twice (#707)", async ({ page }) => {
  await page.route("**/api/vault/secrets", (route) =>
    route.fulfill({
      json: {
        hasKey: false,
        keyChanged: false,
        unlocked: false,
        defaults: [],
        added: [],
        fixed: ["*.eva-secret"],
        waiting: [],
        waitingFiles: [],
      },
    }),
  );
  const sent: unknown[] = [];
  await page.route("**/api/vault/secrets/password", async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        hasKey: true,
        keyChanged: false,
        unlocked: false,
        defaults: [],
        added: [],
        fixed: ["*.eva-secret"],
        waiting: [],
        waitingFiles: [],
      },
    });
  });
  await logIn(page);
  await page.goto("/#/settings/vault/encrypted-files");
  const card = page.getByRole("region", { name: "Encrypted files" });
  await expect(card).toContainText("This vault has no password yet");
  const form = card.getByRole("form", { name: "New vault password" });
  await form.getByLabel("New vault password").fill(vaultPassword);
  await form.getByLabel("The same password again").fill("another long password");
  await form.getByRole("button", { name: "Set the password" }).click();
  await expect(form.getByRole("alert")).toHaveText("The two passwords are not the same.");
  expect(sent).toEqual([]);
  await form.getByLabel("The same password again").fill(vaultPassword);
  await form.getByRole("button", { name: "Set the password" }).click();
  await expect(card.getByRole("status").filter({ hasText: "The vault password is set." })).toBeVisible();
  expect(sent).toEqual([{ password: vaultPassword }]);
});

test("Settings: this tab unlocks, and a default secret pattern waits before it stops (#707)", async ({ page }) => {
  await logInAsDevice(page);
  await page.goto("/#/settings/vault/encrypted-files");
  const card = page.getByRole("region", { name: "Encrypted files" });
  await card.getByLabel("Vault password", { exact: true }).fill(vaultPassword);
  await card.getByRole("button", { name: "Unlock" }).click();
  await expect(card.getByText("This tab is unlocked")).toBeVisible();
  // The pattern of the Encrypt action has no switch: nobody turns it off (#1108).
  const fixed = card
    .getByRole("list", { name: "Default secret files" })
    .getByRole("listitem")
    .filter({ hasText: "*.eva-secret" });
  await expect(fixed).toContainText("Always on");
  await expect(card.getByRole("switch", { name: "Encrypt *.eva-secret" })).toHaveCount(0);

  // A default that the person turns off still applies until a confirmation.
  await card.getByRole("switch", { name: "Encrypt *.pfx" }).click();
  await card.getByRole("button", { name: "Save the list" }).click();
  await expect(card.getByRole("status").filter({ hasText: "These patterns still apply" })).toContainText("*.pfx");
  await expect(card).toContainText("No encrypted file matches them now.");
  await card.getByRole("switch", { name: "Encrypt *.pfx" }).click();
  await card.getByRole("button", { name: "Save the list" }).click();
  await expect(card.getByText("These patterns still apply")).toHaveCount(0);
  await card.getByRole("button", { name: "Lock" }).click();
  // The unlocked view also has a "New vault password" field, so only the exact label waits for the locked view.
  await expect(card.getByLabel("Vault password", { exact: true })).toBeVisible();
});

test("Files: an encrypted file shows a lock, opens with the vault password, saves and locks again (#707)", async ({
  page,
}, testInfo) => {
  const path = `Private/${testInfo.project.name}.secrets`;
  await logInAsDevice(page);
  const password = vaultPassword;
  // The secret file never shows its text before the unlock, not even to a raw request.
  expect(await (await page.request.get(`/api/files?path=${path}`)).text()).not.toContain("demo-value");

  await page.goto(`/#/files/${path}`);
  await expect(page.getByText("This file is encrypted.")).toBeVisible();
  await page.getByLabel("Vault password").fill("a wrong password");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("Vault password").fill(password);
  await page.getByRole("button", { name: "Unlock" }).click();
  const file = page.getByRole("region", { name: "File text" });
  await expect(file).toContainText("API_KEY=demo-value");

  await file.getByRole("button", { name: "Edit" }).click();
  await file.getByLabel(`Text of ${path}`).fill("API_KEY=new-value\n");
  await file.getByRole("button", { name: "Save" }).click();
  // The editor closes only when the save lands: a Lock before that would ask about the unsaved text.
  await expect(file.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await expect(file).toContainText("API_KEY=new-value");
  expect(await (await page.request.get(`/api/files?path=${path}`)).text()).not.toContain("new-value");

  // An unsaved edit makes Lock ask first. A no keeps the edit.
  await file.getByRole("button", { name: "Edit" }).click();
  await file.getByLabel(`Text of ${path}`).fill("API_KEY=draft-value\n");
  page.once("dialog", (dialog) => void dialog.dismiss());
  await chooseFileAction(page, "Lock encrypted files");
  await expect(file.getByLabel(`Text of ${path}`)).toHaveValue("API_KEY=draft-value\n");
  page.once("dialog", (dialog) => void dialog.accept());
  await chooseFileAction(page, "Lock encrypted files");
  await expect(page.getByLabel("Vault password")).toBeVisible();
  // The decrypted draft went with the lock: the unlock opens the saved text, not the editor.
  await page.getByLabel("Vault password").fill(password);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(file).toContainText("API_KEY=new-value");
  await expect(file.getByLabel(`Text of ${path}`)).toHaveCount(0);
  await chooseFileAction(page, "Lock encrypted files");
  await expect(page.getByLabel("Vault password")).toBeVisible();
  await page.reload();
  await expect(page.getByText("This file is encrypted.")).toBeVisible();
});

for (const [end, saved] of [
  [".eva-secret", ""],
  [".secrets", ".secrets"],
] as const)
  test(`Files: an unlocked encrypted image named ${end} downloads as ${saved === "" ? "the plain name" : "it is"} (#1108)`, async ({
    page,
  }, testInfo) => {
    const name = `${testInfo.project.name}-photo.png`;
    await logInAsDevice(page);
    await page.goto(`/#/files/Private/${name}${end}`);
    await page.getByLabel("Vault password").fill(vaultPassword);
    await page.getByRole("button", { name: "Unlock" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: `Download ${name}${saved}` }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(`${name}${saved}`);
    const bytes = readFileSync(await file.path());
    expect([...bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

test("Files: Encrypt gives a plain file the .eva-secret end, and it opens with the lock (#1108)", async ({
  page,
}, testInfo) => {
  const name = `${testInfo.project.name}-plan.md`;
  await logIn(page);
  await page.goto(`/#/files/Private/${name}`);
  await expect(page.getByText("A plan that only I may read.")).toBeVisible();
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain(`It becomes ${name}.eva-secret`);
    void dialog.accept();
  });
  await chooseFileAction(page, "Encrypt");
  await expect(page).toHaveURL(new RegExp(`${name.replace(".", "\\.")}\\.eva-secret$`));
  await expect(page.getByText("This file is encrypted.")).toBeVisible();
  // An encrypted file has no Encrypt item.
  await page.locator(".files-preview").getByRole("button", { name: "More actions" }).click();
  await expect(
    page.getByRole("menu", { name: "File actions" }).getByRole("menuitem", { name: "Copy name" }),
  ).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Encrypt" })).toHaveCount(0);
});

test("Files: Encrypt works on an image too, and warns about an unsaved edit of a text file (#1108)", async ({
  page,
}, testInfo) => {
  const run = testInfo.project.name;
  await logIn(page);
  await page.goto(`/#/files/Private/${run}-scan.png`);
  page.once("dialog", (dialog) => void dialog.accept());
  await chooseFileAction(page, "Encrypt");
  await expect(page).toHaveURL(/scan\.png\.eva-secret$/);
  await expect(page.getByText("This file is encrypted.")).toBeVisible();

  const draft = `Private/${run}-draft.md`;
  await page.goto(`/#/files/${draft}`);
  const file = page.getByRole("region", { name: "File text" });
  await file.getByRole("button", { name: "Edit" }).click();
  await file.getByRole("textbox", { name: `Text of ${draft}` }).fill("# Draft\n\nAn edit that is not saved.\n");
  let question = "";
  page.once("dialog", (dialog) => {
    question = dialog.message();
    void dialog.dismiss();
  });
  await chooseFileAction(page, "Encrypt");
  await expect.poll(() => question).toContain("Your unsaved changes are lost.");
  await expect(page).toHaveURL(/draft\.md$/);
});

test("Files: the Encrypt question says when old plain versions stay on the vault remote (#1110)", async ({
  page,
}, testInfo) => {
  const name = `${testInfo.project.name}-draft.md`;
  await page.route("**/api/vault/secrets/plain-history*", (route) => route.fulfill({ json: { plain: true } }));
  await logIn(page);
  await page.goto(`/#/files/Private/${name}`);
  let question = "";
  page.once("dialog", (dialog) => {
    question = dialog.message();
    void dialog.dismiss();
  });
  await chooseFileAction(page, "Encrypt");
  await expect.poll(() => question).toContain("Its old plain versions stay on the vault remote");
  expect(question).toContain("change each key or password in it");
  await expect(page).toHaveURL(/draft\.md$/);
});

test("Files: Encrypt refuses a file that Eva keeps plain, and says why (#1108)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app/AGENTS.md");
  page.once("dialog", (dialog) => void dialog.accept());
  await chooseFileAction(page, "Encrypt");
  await expect(page.getByText("Eva keeps this file plain, so she does not encrypt it.")).toBeVisible();
  await expect(page).toHaveURL(/AGENTS\.md$/);
});

test("Files: Decrypt turns an unlocked .eva-secret image into the plain file, after a warning (#1109)", async ({
  page,
}, testInfo) => {
  const name = `${testInfo.project.name}-badge.png`;
  await logInAsDevice(page);
  await page.goto(`/#/files/Private/${name}.eva-secret`);
  // A locked file shows only the unlock form.
  await expect(page.getByText("This file is encrypted.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Decrypt" })).toHaveCount(0);
  await page.getByLabel("Vault password").fill(vaultPassword);
  await page.getByRole("button", { name: "Unlock" }).click();
  let question = "";
  page.once("dialog", (dialog) => {
    question = dialog.message();
    void dialog.accept();
  });
  await page.getByRole("button", { name: "Decrypt" }).click();
  await expect(page).toHaveURL(new RegExp(`${name.replace(".", "\\.")}$`));
  expect(question).toContain(`It becomes ${name}, a plain file`);
  expect(question).toContain("goes to the vault remote");
  await expect(page.getByText("This file is encrypted.")).toHaveCount(0);
});

test("Files: Decrypt of a text file is in its menu, and a .secrets file has no Decrypt (#1109)", async ({
  page,
}, testInfo) => {
  const run = testInfo.project.name;
  await logInAsDevice(page);
  await page.goto(`/#/files/Private/${run}.secrets`);
  await page.getByLabel("Vault password").fill(vaultPassword);
  await page.getByRole("button", { name: "Unlock" }).click();
  const secrets = page.getByRole("region", { name: "File text" });
  await secrets.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Lock encrypted files" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Decrypt" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.goto(`/#/files/Private/${run}-memo.md.eva-secret`);
  const memo = page.getByRole("region", { name: "File text" });
  await expect(memo).toContainText("A memo to decrypt.");
  await memo.getByRole("button", { name: "More actions" }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("menuitem", { name: "Decrypt" }).click();
  await expect(page).toHaveURL(new RegExp(`${run}-memo\\.md$`));
  await expect(page.getByRole("region", { name: "File text" })).toContainText("A memo to decrypt.");
});

test("Files: a wide screen shows each folder of the path as a column, and the file can fill the page (issue 308)", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone shows the last column alone.");
  await logIn(page);
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app/AGENTS.md");
  const vaultList = page.getByRole("list", { name: "Contents of Vault" });
  const file = page.getByRole("region", { name: "File text" });
  await expect(vaultList).toBeVisible();
  await expect(page.getByRole("list", { name: "Contents of Projects" })).toBeVisible();
  await expect(file.getByRole("heading", { name: "Example app" })).toBeVisible();
  // The open folder of each column is marked, so the path shows at a glance.
  await expect(vaultList.getByRole("link", { name: "Projects" })).toHaveAttribute("aria-current", "true");
  await chooseFileAction(page, "Make the file large");
  await expect(vaultList).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(vaultList).toBeVisible();
  await chooseFileAction(page, "Make the file large");
  // Escape closes the open menu first, and the file stays large.
  const more = file.getByRole("button", { name: "More actions" });
  await more.click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu", { name: "File actions" })).toHaveCount(0);
  await expect(vaultList).toBeHidden();
  await chooseFileAction(page, "Make the file small");
  await expect(vaultList).toBeVisible();
  // A choice from the keyboard keeps the focus on the menu button, so the person goes on from there.
  await more.focus();
  await page.keyboard.press("Enter");
  // The menu opens with the focus on its first item.
  await expect(page.getByRole("menuitem", { name: "Add to favorites" })).toBeFocused();
  await page.getByRole("menuitem", { name: "Make the file large" }).focus();
  await page.keyboard.press("Enter");
  await expect(vaultList).toBeHidden();
  await expect(more).toBeFocused();
  // A tap outside only closes the menu: the person picked nothing, so the focus stays where the tap left it.
  await more.click();
  await file.locator(".files-file-bar > .files-size").click();
  await expect(page.getByRole("menu", { name: "File actions" })).toHaveCount(0);
  await expect(more).not.toBeFocused();
});

test("Files: a file shows its type in colour, and a long name loses the part that the person picks", async ({
  page,
}) => {
  const name = "Quarterly report for the board meeting of the year, final version.pdf";
  await page.route("**/api/files?path=Docs", (route) =>
    route.fulfill({
      json: {
        kind: "folder",
        path: "Docs",
        entries: [
          { name, kind: "file", size: 1234 },
          { name: "Makefile", kind: "file", size: 10 },
        ],
      },
    }),
  );
  await logIn(page);
  await page.goto("/#/files/Docs");
  // The badge shows the type, so a smart name drops the extension.
  const row = page
    .getByRole("list", { name: "Contents of Docs" })
    .getByRole("link", { name: name.replace(/\.pdf$/, "") });
  await expect(row).toHaveAttribute("data-tooltip", name);
  await expect(row.locator(".files-badge.type-red")).toHaveText("PDF");
  // The middle gives way by default, so the start and the end stay.
  await expect(page.locator("html")).toHaveAttribute("data-file-name-cut", "middle");
  await expect(row.locator(".files-name-tail")).toHaveText(/version$/);
  const headIsCut = await row
    .locator(".files-name-head")
    .evaluate((element) => element.scrollWidth > element.clientWidth);
  expect(headIsCut).toBe(true);
  await openSettings(page, "Personalize");
  await page.getByRole("group", { name: "Long file names" }).getByRole("button", { name: "End" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-file-name-cut", "end");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-file-name-cut", "end");
});

test("Files: the search finds a name, then the text inside a file, and a match opens", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/files");
  const field = page.getByRole("searchbox", { name: "Search the vault" });
  await field.fill("trips");
  const results = page.getByRole("list", { name: "Search results" });
  // Other tests can leave a copy of the file in a clone (#706), so only the Journal match counts.
  await expect(results.getByRole("link").filter({ hasText: "Journal" })).toHaveCount(1);
  await field.fill("Shopping");
  await expect(page.getByText("No file or folder has this name.")).toBeVisible();
  // A switch shows its state by its shape, so the option reads as one that turns on (#1165).
  const inside = page.getByRole("switch", { name: "Search inside files" });
  await expect(inside).toHaveAttribute("aria-checked", "false");
  // The option sits in the search pill, on the line of the text, also on a phone.
  const fieldBox = await field.boundingBox();
  const insideBox = await inside.boundingBox();
  expect(insideBox?.y ?? 0).toBeLessThan((fieldBox?.y ?? 0) + (fieldBox?.height ?? 0));
  expect(insideBox?.y ?? 0).toBeGreaterThanOrEqual((fieldBox?.y ?? 0) - (insideBox?.height ?? 0));
  // A tap on the words turns the switch on too.
  await page.locator(".files-search").getByText("Inside files", { exact: true }).click();
  await expect(inside).toHaveAttribute("aria-checked", "true");
  // The ring of the pill means "you can type": a click on the switch does not light it.
  await expect(page.locator(".files-search .search-field")).toHaveCSS("outline-style", "none");
  const match = results.getByRole("link").filter({ hasText: "# Shopping" }).first();
  await expect(match).toContainText("Line 1:");
  await match.click();
  await expect(page).toHaveURL(/#\/files\/Notes\/.+-list\.md$/);
  await expect(field).toHaveValue("");
  await expect(page.getByRole("region", { name: "File text" })).toBeVisible();
});

test("Files: a button counts the notes that link to the open file, and lists them (#992)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/files/Methods/Small%20steps.md");
  const button = page.getByRole("button", { name: "Notes that link here: 2" });
  await expect(button).toHaveText("2");
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Linked from" });
  const list = dialog.getByRole("list", { name: "Notes that link here" });
  await expect(list.getByRole("link")).toHaveCount(2);
  await expect(list.getByRole("link").filter({ hasText: "Weekly review" })).toContainText("[[Small steps]]");
  await list.getByRole("link").filter({ hasText: "Garden" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/#\/files\/Journal\/2027-garden\.md$/);
  await expect(page.getByRole("button", { name: "Notes that link here: 0" })).toBeVisible();
});

/** The width inside the padding: the row of columns has padding for the shadows of its cards. */
function contentWidth(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  });
}

test("Files: a wide column takes at least a quarter of the row", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone shows the last column alone.");
  await logIn(page);
  await page.goto("/#/files/Projects");
  const row = page.locator(".files-columns");
  const column = page.locator(".files-pane").filter({ has: page.getByRole("list", { name: "Contents of Vault" }) });
  await expect(column).toBeVisible();
  const rowWidth = await contentWidth(row);
  const columnWidth = (await column.boundingBox())?.width ?? 0;
  expect(columnWidth).toBeGreaterThanOrEqual(rowWidth / 4 - 16);
});

test("Files: an open file takes at least two fifths of the row", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone shows the last column alone.");
  await logIn(page);
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app/AGENTS.md");
  const row = page.locator(".files-columns");
  const file = page.getByRole("region", { name: "File text" });
  await expect(file).toBeVisible();
  const rowWidth = await contentWidth(row);
  const fileWidth = (await file.boundingBox())?.width ?? 0;
  // The gaps take a few pixels.
  expect(fileWidth).toBeGreaterThanOrEqual((rowWidth * 2) / 5 - 24);
});

/** Waits until the column is the given width, give or take the rounding of a pixel. */
async function expectWidth(column: Locator, expected: number): Promise<void> {
  await expect.poll(async () => Math.abs(((await column.boundingBox())?.width ?? 0) - expected)).toBeLessThanOrEqual(1);
}

/** Drags the divider sideways by the offset, in steps, as a hand does. */
async function dragDivider(page: Page, divider: Locator, offset: number): Promise<void> {
  // A wider column can make the row scroll. A divider near the edge of the window leaves no room for the drag.
  await divider.evaluate((element) => element.closest(".files-columns")?.scrollTo({ left: 0 }));
  const box = await divider.boundingBox();
  if (box === null) throw new Error("The divider has no box.");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + offset, y, { steps: 5 });
  await page.mouse.up();
}

test("Files: a drag of a divider resizes only the column at its left (issue 626)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone shows the last column alone.");
  await logIn(page);
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app");
  const column = (name: string): Locator =>
    page.locator(".files-pane").filter({ has: page.getByRole("list", { name: `Contents of ${name}` }) });
  const vault = column("Vault");
  const others = [column("Projects"), column("2025-03-02-1015-example-app")];
  const divider = page.getByRole("separator", { name: "Resize the column Vault" });
  await expect(divider).toBeVisible();
  const usual = (await vault.boundingBox())?.width ?? 0;
  const otherWidths = await Promise.all(others.map(async (other) => (await other.boundingBox())?.width ?? 0));

  await dragDivider(page, divider, 60);
  await expectWidth(vault, usual + 60);
  for (const [index, other] of others.entries()) await expectWidth(other, otherWidths[index] ?? 0);

  // A column never gets narrower than its minimum.
  await dragDivider(page, divider, -300);
  await expectWidth(vault, 180);

  // A click is not a drag, so the arrow keys move the divider right after it.
  await divider.click();
  await page.keyboard.press("ArrowRight");
  await expectWidth(vault, 196);

  // Enter and a double click give the usual width again.
  await page.keyboard.press("Enter");
  await expectWidth(vault, usual);
  await dragDivider(page, divider, 60);
  await expectWidth(vault, usual + 60);
  await divider.dblclick();
  await expectWidth(vault, usual);

  // A drag shows no tooltip over the columns that it moves.
  const box = await divider.boundingBox();
  if (box === null) throw new Error("The divider has no box.");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 5 });
  await page.waitForTimeout(800);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.mouse.up();
  await divider.dblclick();
  await expectWidth(vault, usual);

  // A reload forgets the width.
  await dragDivider(page, divider, 60);
  await expectWidth(vault, usual + 60);
  await page.reload();
  await expect(divider).toBeVisible();
  await expectWidth(vault, usual);
});

test("Files: a quick button makes the file large or small, and the large file hides the search and favorites (issue 733)", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone shows the file alone already.");
  await logIn(page);
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app/AGENTS.md");
  const file = page.getByRole("region", { name: "File text" });
  const vaultList = page.getByRole("list", { name: "Contents of Vault" });
  const search = page.getByRole("searchbox", { name: "Search the vault" });
  // A favorite makes the bar show, so the test can see it hide.
  await page.getByRole("button", { name: "Add to favorites" }).click();
  const favorites = page.getByRole("navigation", { name: "Favorites" });
  await expect(favorites).toBeVisible();
  await expect(search).toBeVisible();
  await file.getByRole("button", { name: "Make the file large" }).click();
  await expect(vaultList).toBeHidden();
  await expect(search).toBeHidden();
  await expect(favorites).toBeHidden();
  await file.getByRole("button", { name: "Make the file small" }).click();
  await expect(vaultList).toBeVisible();
  await expect(search).toBeVisible();
  await expect(favorites).toBeVisible();
  await page.getByRole("button", { name: "Remove from favorites" }).click();
});

test("Files: the one folder view, the large file and a phone show no divider (issue 626)", async ({
  page,
}, testInfo) => {
  await logIn(page);
  if (testInfo.project.name !== "phone") {
    await page.goto("/#/files/Projects/2025-03-02-1015-example-app/AGENTS.md");
    await expect(page.getByRole("separator", { name: "Resize the column Vault" })).toBeVisible();
    await chooseFileAction(page, "Make the file large");
    await expect(page.getByRole("separator")).toHaveCount(0);
    await openSettings(page, "Personalize");
    await page.getByRole("group", { name: "Files view" }).getByRole("button", { name: "One folder" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-files-view", "single");
  }
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app");
  await expect(page.getByRole("list", { name: "Contents of 2025-03-02-1015-example-app" })).toBeVisible();
  await expect(page.getByRole("separator")).toHaveCount(0);
});

test("Files: the one folder view shows only the open folder, and the path leads back", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone always shows one folder.");
  await logIn(page);
  await openSettings(page, "Personalize");
  await page.getByRole("group", { name: "Files view" }).getByRole("button", { name: "One folder" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-files-view", "single");
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app/AGENTS.md");
  const file = page.getByRole("region", { name: "File text" });
  await expect(file.getByRole("heading", { name: "Example app" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Contents of Vault" })).toBeHidden();
  await file.getByRole("button", { name: "More actions" }).click();
  await expect(
    page.getByRole("menu", { name: "File actions" }).getByRole("menuitem", { name: "Download" }),
  ).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Make the file large" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("navigation", { name: "Folder path" }).getByRole("link", { name: "Projects" }).click();
  await expect(page.getByRole("list", { name: "Contents of Projects" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Contents of Vault" })).toBeHidden();
  await expect(page.getByText("Open a file to see it here.")).toBeHidden();
});

test("Files: a phone shows only the open folder (issue 308)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "A wide screen shows every column.");
  await logIn(page);
  await page.goto("/#/files/Projects");
  await expect(page.getByRole("list", { name: "Contents of Projects" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Contents of Vault" })).toBeHidden();
  // The file fills the phone already, so its menu has no large item.
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app/AGENTS.md");
  await page
    .getByRole("region", { name: /^File (text|preview)$/ })
    .getByRole("button", { name: "More actions" })
    .click();
  await expect(
    page.getByRole("menu", { name: "File actions" }).getByRole("menuitem", { name: "Download" }),
  ).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Make the file large" })).toHaveCount(0);
});

test("Files: on a phone, the buttons leave the folder name room for whole words", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "A wide screen has room for the path and the buttons.");
  await logIn(page);
  await page.goto("/#/files/Projects");
  const path = page.getByRole("navigation", { name: "Folder path" });
  const name = path.getByRole("heading", { name: "Projects" });
  await expect(name).toBeVisible();
  await expect(page.locator(".files-header").getByRole("button", { name: "More actions" })).toBeVisible();
  // A squeezed name breaks after each letter, so its box gets tall and narrow.
  const box = await name.boundingBox();
  const lineHeight = await name.evaluate((element) => Number.parseFloat(getComputedStyle(element).lineHeight));
  expect(box?.height ?? 0).toBeLessThan(lineHeight * 1.5);
  const parent = path.getByRole("link", { name: "Vault" });
  const parentBox = await parent.boundingBox();
  expect(parentBox?.height ?? 0).toBeLessThan(lineHeight * 1.5);
});

test("Files: on a phone, the parent folders take one line that shows the nearest parent (#1165)", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "A wide screen has room for the whole path.");
  await logIn(page);
  await page.goto("/#/files/Life/Periods/2019-09-01-example-university-study/Period.md");
  const path = page.getByRole("navigation", { name: "Folder path" });
  const name = path.getByRole("heading", { name: "Period.md" });
  await expect(name).toBeVisible();
  const parents = path.getByRole("link");
  await expect(parents).toHaveCount(4);
  const tops = await parents.evaluateAll((links) => links.map((link) => Math.round(link.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  // The open name takes the next line, under the parents.
  const nameBox = await name.boundingBox();
  expect(nameBox?.y ?? 0).toBeGreaterThan(tops[0] ?? 0);
  // The line starts at its end, so the nearest parent shows in full without a scroll.
  const trail = path.locator(".files-trail");
  const trailBox = await trail.boundingBox();
  const nearestBox = await parents.last().boundingBox();
  expect(nearestBox?.x ?? 0).toBeGreaterThanOrEqual((trailBox?.x ?? 0) - 1);
  expect((nearestBox?.x ?? 0) + (nearestBox?.width ?? 0)).toBeLessThanOrEqual(
    (trailBox?.x ?? 0) + (trailBox?.width ?? 0) + 1,
  );
});

test("Files: the person edits a note, saves it in the vault, and sees it formatted again (issue 308)", async ({
  page,
}, testInfo) => {
  await logIn(page);
  const path = `Notes/${testInfo.project.name}-list.md`;
  await page.goto(`/#/files/${path}`);
  const file = page.getByRole("region", { name: "File text" });
  await expect(file.getByRole("heading", { name: "Shopping" })).toBeVisible();
  await file.getByRole("button", { name: "Edit" }).click();
  const editor = file.getByRole("textbox", { name: `Text of ${path}` });
  await expect(editor).toHaveValue("# Shopping\n\n- Milk\n");
  await editor.fill("# Shopping\n\n- Milk\n- Bread\n");
  await file.getByRole("button", { name: "Save" }).click();
  await expect(file.getByRole("listitem").filter({ hasText: "Bread" })).toBeVisible();
  await expect(editor).toHaveCount(0);
  // The core wrote the file: a reload reads it from the vault.
  await page.reload();
  await expect(file.getByRole("listitem").filter({ hasText: "Bread" })).toBeVisible();
});

test("Files: the person renames a note, and its new address opens it (issue 343, #1117)", async ({
  page,
}, testInfo) => {
  await logIn(page);
  const run = testInfo.project.name;
  await page.goto(`/#/files/Notes/${run}-draft.md`);
  const file = page.getByRole("region", { name: "File text" });
  await expect(file.getByRole("heading", { name: "Draft" })).toBeVisible();
  await chooseFileAction(page, "Rename");
  const dialog = page.getByRole("dialog", { name: `Rename ${run}-draft.md` });
  const field = dialog.getByRole("textbox", { name: "New name" });
  // Escape with a changed name asks first, and the question stays open.
  await field.fill(`${run}-other.md`);
  await field.press("Escape");
  const question = page.getByRole("dialog", { name: "Unsaved changes" });
  await expect(question.getByRole("button", { name: "Discard and close" })).toBeVisible();
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(field).toHaveValue(`${run}-other.md`);
  await field.fill("bad:name.md");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("A name cannot hold these characters")).toBeVisible();
  // On a phone, the toast and the sheet share the bottom of the screen, so the toast closes first.
  await page.getByRole("button", { name: "Close the message" }).click();
  await field.fill(`${run}-plan.md`);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(new RegExp(`#/files/Notes/${run}-plan\\.md$`));
  await expect(page.getByRole("heading", { name: `${run}-plan.md`, level: 1 })).toBeVisible();
  await expect(file.getByRole("heading", { name: "Draft" })).toBeVisible();
  // The core renamed the file: a reload reads it from the vault.
  await page.reload();
  await expect(file.getByRole("heading", { name: "Draft" })).toBeVisible();
});

test("Files: a save of a file that changed meanwhile asks to load it again (issue 308)", async ({ page }) => {
  await logIn(page);
  await page.route("**/api/files", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    return route.fulfill({
      status: 409,
      json: {
        error: "The file changed since you opened it. Load it again, then redo your change.",
        code: "file_changed",
      },
    });
  });
  await page.goto("/#/files/Notes/settings.json");
  const file = page.getByRole("region", { name: "File text" });
  await file.getByRole("button", { name: "Edit" }).click();
  await file.getByRole("textbox").fill("{}");
  await file.getByRole("button", { name: "Save" }).click();
  await expect(file.getByRole("alert")).toContainText("The file changed since you opened it.");
  await file.getByRole("button", { name: "Load again" }).click();
  await expect(file.getByRole("textbox")).toHaveValue('{"theme":"dark","size":2}');
});

test("Files: an edit stays while the person goes to another folder or page, and a save says so (issue 308)", async ({
  page,
}) => {
  await logIn(page);
  // The save answers the file as it is, so the file stays the same for the other tests.
  let saves = 0;
  await page.route("**/api/files", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    saves += 1;
    await new Promise((resolve) => setTimeout(resolve, 300));
    const read = await route.fetch({ method: "GET", url: `${route.request().url()}?path=Notes%2Fsettings.json` });
    return route.fulfill({ response: read });
  });
  await page.goto("/#/files/Notes/settings.json");
  const file = page.getByRole("region", { name: "File text" });
  await file.getByRole("button", { name: "Edit" }).click();
  await file.getByRole("textbox").fill('{"theme":"light"}');
  await page.getByRole("navigation", { name: "Folder path" }).getByRole("link", { name: "Notes" }).click();
  await page.getByRole("button", { name: chatsButton }).click();
  // Files opens the folder that the person left (#1206).
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await expect(page).toHaveURL(/#\/files\/Notes$/);
  await page
    .getByRole("list", { name: "Contents of Notes" })
    .getByRole("link", { name: /settings/ })
    .click();
  await expect(file.getByRole("textbox")).toHaveValue('{"theme":"light"}');
  await file.getByRole("button", { name: "Save" }).dblclick();
  await expect(file.getByRole("textbox")).toHaveCount(0);
  expect(saves).toBe(1);
  await expect(file.getByRole("alert")).toHaveCount(0);
  await expect(file.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
});

test("Files: a CSV file shows as a table that sorts and filters, and its plain text stays one choice away (#1210)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Notes/expenses.csv");
  const file = page.getByRole("region", { name: "File text" });
  const table = file.getByRole("table");
  const column = (index: number): Promise<string[]> => table.locator(`tbody tr td:nth-child(${index})`).allInnerTexts();
  await expect(table.getByRole("columnheader")).toHaveCount(5);
  await expect(file.getByRole("status")).toHaveText("4 rows");
  // A short cell stays on one line, and only a long cell wraps.
  const heightOf = (name: string): Promise<number> =>
    table.getByRole("cell", { name }).evaluate((cell) => cell.getBoundingClientRect().height);
  expect(await heightOf("A return ticket for the weekend trip")).toBeGreaterThan(await heightOf("2025-07-10"));
  await expect(table.getByRole("cell", { name: "2025-07-10" })).toHaveCSS("white-space", "pre");
  // A quoted cell keeps its comma.
  await expect(table.getByRole("cell", { name: "Corner bakery, north" })).toBeVisible();

  // The amounts sort by value, and the header says the direction.
  const amount = table.getByRole("columnheader", { name: "amount" });
  await amount.getByRole("button", { name: "amount" }).click();
  await expect(amount).toHaveAttribute("aria-sort", "ascending");
  expect(await column(3)).toEqual(["-33.50", "-9", "-6.50", "474.00"]);
  await amount.getByRole("button", { name: "amount" }).click();
  await expect(amount).toHaveAttribute("aria-sort", "descending");
  expect(await column(3)).toEqual(["474.00", "-6.50", "-9", "-33.50"]);
  await amount.getByRole("button", { name: "amount" }).click();
  await expect(amount).toHaveAttribute("aria-sort", "none");
  expect(await column(3)).toEqual(["-6.50", "474.00", "-33.50", "-9"]);

  // A filter keeps the rows that match, in any letter case.
  await table.getByRole("searchbox", { name: "Filter category" }).fill("FOOD");
  await expect(file.getByRole("status")).toHaveText("2 of 4 rows");
  expect(await column(2)).toEqual(["Corner bakery, north", "Market"]);
  await table.getByRole("searchbox", { name: "Filter shop" }).fill("train");
  await expect(file.getByText("No row matches the filters.")).toBeVisible();
  await file.getByRole("button", { name: "Clear the filters" }).click();
  await expect(file.getByRole("status")).toHaveText("4 rows");

  // The page never scrolls sideways: a wide table scrolls inside its own box.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (test.info().project.name === "phone") {
    const box = file.locator(".files-table-scroll");
    expect(await box.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  }

  await chooseFileView(page, "Raw");
  await expect(table).toHaveCount(0);
  await expect(file.locator("pre")).toContainText('2025-07-01,"Corner bakery, north",-6.50,food');
  await chooseFileView(page, "Formatted");
  await expect(table).toBeVisible();

  // Edit opens the text of the file, not the table. A sort never changes it: the rows keep the order of the file.
  await amount.getByRole("button", { name: "amount" }).click();
  await expect(amount).toHaveAttribute("aria-sort", "ascending");
  await file.getByRole("button", { name: "Edit" }).click();
  await expect(file.getByRole("textbox")).toHaveValue(
    /^date,shop,amount,category,note\n2025-07-01,.*\n2025-07-03,.*\n2025-07-06,.*\n2025-07-10,.*\n$/,
  );
});

test("Files: an HTML file shows as a page with no network, and its code stays one choice away (#1381)", async ({
  page,
}) => {
  await logIn(page);
  const name = `${test.info().project.name}-report`;
  await page.goto(`/#/files/Notes/Formats/${name}.html`);
  const file = page.getByRole("region", { name: "File text" });
  const frame = page.frameLocator(`iframe[aria-label="Page: ${name}"]`);
  await expect(frame.getByRole("heading", { name: "Year report" })).toBeVisible();
  await expect(frame.getByText("The script ran.")).toBeVisible();
  // The frame has no origin and no network, so the script reads nothing of Eva.
  await expect(frame.getByText("The page reached nothing.")).toBeVisible();
  await expect(file.locator("iframe")).toHaveAttribute("sandbox", "allow-scripts");

  await chooseFileView(page, "Raw");
  await expect(file.locator("iframe")).toHaveCount(0);
  await expect(file.locator("pre")).toContainText("<h1>Year report</h1>");
  await expect(file.locator("pre .code-tag").filter({ hasText: "<h1" })).toHaveCount(1);
  await chooseFileView(page, "Formatted");
  await expect(frame.getByRole("heading", { name: "Year report" })).toBeVisible();

  // A save shows the new text in the page.
  await file.getByRole("button", { name: "Edit" }).click();
  const editor = file.getByRole("textbox");
  await editor.fill((await editor.inputValue()).replace("<h1>Year report</h1>", "<h1>Month report</h1>"));
  await file.getByRole("button", { name: "Save" }).click();
  await expect(frame.getByRole("heading", { name: "Month report" })).toBeVisible();

  await file.getByRole("button", { name: `Open ${name} in full screen` }).click();
  await expect(page.frameLocator(".widget-full iframe").getByRole("heading", { name: "Month report" })).toBeVisible();
});

test("Files: an HTML file that Eva does not show as a page shows its code under a note (#1381)", async ({ page }) => {
  await logIn(page);
  await page.route("**/api/pages/frame", (route) =>
    route.fulfill({ json: { state: "too-large", reason: "The file is too large." } }),
  );
  await page.goto(`/#/files/Notes/Formats/${test.info().project.name}-report.html`);
  const file = page.getByRole("region", { name: "File text" });
  await expect(
    file.getByText("This page is larger than 2 MB, so Eva does not show it. Its code shows below."),
  ).toBeVisible();
  await expect(file.locator("iframe")).toHaveCount(0);
  await expect(file.locator("pre .code-tag").filter({ hasText: "<html" })).toHaveCount(1);
});

test("Files: an XML file and a file of JSON lines show as trees that fold, and a broken one shows as code (#1381)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Notes/Formats/trips.xml");
  const file = page.getByRole("region", { name: "File text" });
  const tree = file.locator(".files-tree");
  await expect(tree.getByText("<name>North coast</name>")).toBeVisible();
  const trip = tree.getByRole("button", { name: '<trip id="1">' });
  await expect(trip).toHaveAttribute("aria-expanded", "true");
  await trip.click();
  // A folded node says how many items it holds, and hides them.
  await expect(trip).toHaveAttribute("aria-expanded", "false");
  await expect(trip).toHaveText('<trip id="1">2 items</trip>');
  await expect(tree.getByText("<name>North coast</name>")).toHaveCount(0);
  await trip.click();
  await expect(tree.getByText("<name>North coast</name>")).toBeVisible();
  await chooseFileView(page, "Raw");
  await expect(file.locator("pre")).toContainText('<?xml version="1.0"?>');
  await expect(file.locator("pre .code-tag").filter({ hasText: "<trips" })).toHaveCount(1);

  await page.goto("/#/files/Notes/Formats/steps.jsonl");
  await expect(tree.getByRole("button", { name: "{" })).toHaveCount(2);
  await expect(tree.getByText('"day": "Tuesday"')).toBeVisible();

  await page.goto("/#/files/Notes/Formats/broken.xml");
  await expect(file.locator("pre")).toHaveText("<trips><trip></trips>\n");
  await expect(file.locator(".code-tag").first()).toHaveText("<trips");
  await expect(tree).toHaveCount(0);
  // The only view is the code, so the bar offers no other one.
  await expect(fileViews(page)).toHaveCount(0);
});

test("Files: a large tree opens its first levels, and a long list shows 200 items and a button for more (#1381)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Notes/Formats/readings.json");
  const tree = page.getByRole("region", { name: "File text" }).locator(".files-tree");
  await expect(tree.getByText('"unit": "steps"')).toBeVisible();
  // The days show, and each day stays folded.
  const days = tree.getByRole("button", { name: /^\{\d+ items\}$/ });
  await expect(days).toHaveCount(200);
  await expect(tree.getByText('"day": 1', { exact: true })).toHaveCount(0);
  await days.first().click();
  await expect(tree.getByText('"day": 1', { exact: true })).toBeVisible();
  await tree.getByRole("button", { name: "Show 50 more items" }).click();
  await expect(tree.getByRole("button", { name: /^\{\d+ items\}$/ })).toHaveCount(249);
});

test("Files: a long CSV table shows 200 rows and a button for more, and a broken one shows as plain text (#1210)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Notes/readings.csv");
  const file = page.getByRole("region", { name: "File text" });
  const rows = file.getByRole("table").locator("tbody tr");
  // The semicolon is the separator, and the comma is the decimal mark.
  await expect(file.getByRole("table").getByRole("columnheader")).toHaveCount(2);
  await expect(rows).toHaveCount(200);
  await file.getByRole("button", { name: "Show 50 more rows" }).click();
  await expect(rows).toHaveCount(250);
  await expect(file.getByRole("button", { name: /more rows/ })).toHaveCount(0);
  const reading = file.getByRole("table").getByRole("columnheader", { name: "reading" });
  await reading.getByRole("button", { name: "reading" }).click();
  await expect(rows.first().locator("td").nth(1)).toHaveText("0,5");

  await page.goto("/#/files/Notes/broken.csv");
  await expect(file.locator("pre")).toContainText('Milk,"no end');
  await expect(file.getByRole("table")).toHaveCount(0);
  await file.getByRole("button", { name: "More actions" }).click();
  const menu = page.getByRole("menu", { name: "File actions" });
  await expect(
    menu
      .getByRole("menuitem", { name: "Wrap long lines" })
      .or(menu.getByRole("menuitem", { name: "Do not wrap long lines" })),
  ).toBeVisible();
  await expect(fileViews(page)).toHaveCount(0);
});

test("Files: long lines wrap, and the More actions menu turns the wrap off and on (issue 484)", async ({ page }) => {
  const text = `${"word ".repeat(400)}\nshort line\n`;
  await page.route("**/api/files?path=Notes%2Flong.txt", (route) =>
    route.fulfill({
      json: { kind: "file", path: "Notes/long.txt", size: text.length, text, version: "v1", editable: true },
    }),
  );
  await logIn(page);
  await page.goto("/#/files/Notes/long.txt");
  const shown = page.getByRole("region", { name: "File text" }).locator("pre");
  const overflows = (): Promise<boolean> => shown.evaluate((element) => element.scrollWidth > element.clientWidth);
  await expect(shown).toContainText("short line");
  expect(await overflows()).toBe(false);
  await chooseFileAction(page, "Do not wrap long lines");
  await expect.poll(overflows).toBe(true);
  // The choice stays for the next file, as the large view does.
  await page.goto("/#/files/Notes/settings.json");
  await page.goto("/#/files/Notes/long.txt");
  await expect(shown).toContainText("short line");
  expect(await overflows()).toBe(true);
  await chooseFileAction(page, "Wrap long lines");
  await expect.poll(overflows).toBe(false);
});

test("Files: the Copy button of a code block sits in its top right corner, clear of the code (#587)", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const line = "echo word ".repeat(80).trim();
  const text = `# Setup\n\n\`\`\`sh\n${line}\n\`\`\`\n\n\`\`\`sh\nls\n\`\`\`\n`;
  await page.route("**/api/files?path=Notes%2Fsetup.md", (route) =>
    route.fulfill({
      json: { kind: "file", path: "Notes/setup.md", size: text.length, text, version: "v1", editable: true },
    }),
  );
  await logIn(page);
  await page.goto("/#/files/Notes/setup.md");
  const file = page.getByRole("region", { name: "File text" });
  const box = file.locator(".code-box").first();
  const block = box.locator("pre");
  const copy = box.getByRole("button", { name: "Copy the code" });
  await expect(copy).toBeVisible();
  // The button takes no line of its own: it sits in the corner, over the top of the code.
  const corner = await box.boundingBox();
  const button = await copy.boundingBox();
  const code = await block.boundingBox();
  expect(corner !== null && button !== null && code !== null).toBe(true);
  if (corner === null || button === null || code === null) return;
  expect(corner.x + corner.width - (button.x + button.width)).toBeLessThanOrEqual(8);
  expect(button.y - corner.y).toBeLessThanOrEqual(8);
  expect(button.y).toBeGreaterThan(code.y);
  expect(button.y + button.height).toBeLessThanOrEqual(corner.y + corner.height);
  // A wrapped line ends before the button, so no letter runs under it.
  // A space at the end of a wrapped line hangs past the edge, so only the letters count.
  const textRight = await block.locator("code").evaluate((element) => {
    const node = element.firstChild;
    const text = node?.textContent ?? "";
    const range = document.createRange();
    let right = 0;
    for (let index = 0; index < text.length; index += 1) {
      if (node === null || /\s/.test(text.charAt(index))) continue;
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      right = Math.max(right, range.getBoundingClientRect().right);
    }
    return right;
  });
  expect(textRight).toBeLessThanOrEqual(button.x);
  // A block of one line is as tall as its button, so the button does not stick out under it.
  const short = file.locator(".code-box").last();
  const shortBox = await short.boundingBox();
  const shortButton = await short.getByRole("button", { name: "Copy the code" }).boundingBox();
  expect((shortButton?.y ?? 0) + (shortButton?.height ?? 0)).toBeLessThanOrEqual(
    (shortBox?.y ?? 0) + (shortBox?.height ?? 0),
  );
  // A code block in a formatted note wraps too (issue 484).
  expect(await block.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(false);
  // A long line scrolls under a still button.
  await chooseFileAction(page, "Do not wrap long lines");
  const before = await copy.boundingBox();
  await block.evaluate((element) => element.scrollTo({ left: element.scrollWidth }));
  expect(await block.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  expect((await copy.boundingBox())?.x).toBe(before?.x);
  await copy.click();
  await expect(box.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(line);
});

test("Files: a path that the core tidies still shows its folder (issue 253)", async ({ page }) => {
  await logIn(page);
  // The page keeps `Projects\`, and the core answers for `Projects`.
  await page.goto("/#/files/Projects%5C");
  await expect(page.getByRole("list", { name: "Contents of Projects\\" })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Example app/ })).toBeVisible();
});

test("Files: smart names show a project title and a date pill, and Real shows the real names (issue 429)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Journal");
  const row = page.getByRole("list", { name: "Contents of Journal" }).getByRole("link", { name: /trips/ });
  await expect(row.locator(".files-name-text")).toHaveText("trips");
  await expect(row.locator(".files-date")).toHaveText("2027");
  await expect(row.locator(".files-badge")).toHaveText("MD");
  await expect(row).toHaveAttribute("data-tooltip", "2027-trips.md");

  await page.goto("/#/files/Projects/2025-03-02-1015-example-app");
  const path = page.getByRole("navigation", { name: "Folder path" });
  await expect(path.getByRole("heading", { level: 1, name: "Example app" })).toBeVisible();
  await expect(path.locator(".files-date")).toHaveText("2 Mar 2025, 10:15");
  // A phone shows no tooltip, so the real name stays in view.
  await expect(path.locator(".files-real-name")).toHaveText("Real name: 2025-03-02-1015-example-app");

  await openSettings(page, "Personalize");
  await page.getByRole("group", { name: "File names" }).getByRole("button", { name: "Real" }).click();
  await page.goto("/#/files/Journal");
  await expect(page.getByRole("link", { name: "2027-trips.md" })).toBeVisible();
  await expect(page.locator(".files-date")).toHaveCount(0);
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app");
  await expect(page.getByRole("heading", { level: 1, name: "2025-03-02-1015-example-app" })).toBeVisible();
  await expect(page.locator(".files-real-name")).toHaveCount(0);
});

test("Files: Try again reads a folder again after a failed read (issue 253)", async ({ page }) => {
  await logIn(page);
  let failNext = true;
  await page.route("**/api/files?path=Projects", async (route) => {
    if (!failNext) return route.continue();
    failNext = false;
    return route.fulfill({ status: 500, json: { error: "Eva failed to handle the request." } });
  });
  await page.goto("/#/files/Projects");
  await expect(page.getByRole("alert").filter({ hasText: "Eva failed to handle the request." })).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("link", { name: /^Example app/ })).toBeVisible();
});

test("Files: the person stars a note, it shows first on the page, and a tap opens it (issue 349)", async ({
  page,
}, testInfo) => {
  await logIn(page);
  const name = `${testInfo.project.name}-list.md`;
  await page.goto(`/#/files/Notes/${name}`);
  const favorites = page.getByRole("navigation", { name: "Favorites" });
  await expect(page.getByRole("region", { name: "File text" })).toBeVisible();
  await page.getByRole("button", { name: "Add to favorites" }).click();
  await expect(page.getByRole("button", { name: "Remove from favorites" })).toHaveAttribute("aria-pressed", "true");
  await expect(favorites.getByRole("link", { name })).toHaveAttribute("aria-current", "page");

  // The favorites live in the vault, so they stay after a reload, on any folder of the page.
  await page.goto("/#/files/Projects");
  await page.reload();
  await favorites.getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await page.getByRole("button", { name: "Remove from favorites" }).click();
  await expect(page.getByRole("button", { name: "Add to favorites" })).toBeVisible();
  await expect(favorites.getByRole("link", { name })).toHaveCount(0);
});

test("Files: a folder column scrolls to the open entry, deep in a long list", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "phone", "A phone shows only the last column.");
  const names = Array.from({ length: 60 }, (_, index) => `folder-${String(index).padStart(2, "0")}`);
  await page.route("**/api/files?path=Docs", (route) =>
    route.fulfill({
      json: { kind: "folder", path: "Docs", entries: names.map((name) => ({ name, kind: "folder", size: null })) },
    }),
  );
  await page.route("**/api/files?path=Docs%2Ffolder-55", (route) =>
    route.fulfill({ json: { kind: "folder", path: "Docs/folder-55", entries: [] } }),
  );
  await logIn(page);
  await page.goto("/#/files/Docs/folder-55");
  const open = page.getByRole("list", { name: "Contents of Docs" }).getByRole("link", { name: "folder-55" });
  await expect(open).toHaveAttribute("aria-current", "true");
  await expect(open).toBeInViewport();
});

test("Files: a favorite that is gone shows as missing, and the person removes it (issue 349)", async ({ page }) => {
  await logIn(page);
  const stored = [{ path: "Old/gone.md", name: "gone.md", kind: "missing" }];
  await page.route("**/api/files/favorites", async (route) => {
    if (route.request().method() === "GET") await route.fulfill({ json: stored });
    else await route.fulfill({ json: [] });
  });
  await page.goto("/#/files");
  const favorites = page.getByRole("navigation", { name: "Favorites" });
  await expect(favorites.getByText("Missing")).toBeVisible();
  await favorites.getByRole("button", { name: "Remove gone.md from favorites" }).click();
  await expect(favorites).toHaveCount(0);
});

test("Files: a file and a folder download from their menus, and a failed download says why", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/files/Projects/2025-03-02-1015-example-app/AGENTS.md");
  const file = page.getByRole("region", { name: "File text" });
  await expect(file.getByRole("heading", { name: "Example app" })).toBeVisible();
  const fileDownload = page.waitForEvent("download");
  await chooseFileAction(page, "Download");
  expect((await fileDownload).suggestedFilename()).toBe("AGENTS.md");
  // The menu closes as the download starts, so the error shows under the file bar.
  await page.route("**/api/files/download?path=Projects%2F2025-03-02-1015-example-app%2FAGENTS.md", (route) =>
    route.fulfill({ status: 409, json: { error: "The file changed while Eva read it." } }),
  );
  await chooseFileAction(page, "Download");
  await expect(file.getByRole("alert").filter({ hasText: "The file changed" })).toBeVisible();

  await page.goto("/#/files/Projects");
  const folderDownload = page.waitForEvent("download");
  await chooseFolderAction(page, "Download as zip");
  expect((await folderDownload).suggestedFilename()).toBe("Projects.zip");

  await page.route("**/api/files/download?path=Projects", (route) =>
    route.fulfill({ status: 409, json: { error: "This is larger than 200 MB, so Eva does not download it." } }),
  );
  await chooseFolderAction(page, "Download as zip");
  await expect(page.getByRole("alert").filter({ hasText: "larger than 200 MB" })).toBeVisible();
});

test("Files: an image and a sound show on the page, and another file that is not text shows why not (issue 737)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Media/landscape.png");
  const preview = page.getByRole("region", { name: "File preview" });
  const picture = preview.getByRole("img", { name: "landscape.png" });
  await expect(picture).toBeVisible();
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(160);
  await expect(preview.getByText("857 B")).toBeVisible();
  // The page holds the bytes already, so Download does not read them again.
  let reads = 0;
  page.on("request", (request) => {
    if (request.url().includes("/api/files/download")) reads += 1;
  });
  await preview.getByRole("button", { name: "More actions" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menu", { name: "File actions" }).getByRole("menuitem", { name: "Download" }).click();
  expect((await download).suggestedFilename()).toBe("landscape.png");
  expect(reads).toBe(0);

  await page.goto("/#/files/Media/silence.wav");
  const sound = page.getByRole("region", { name: "File preview" }).locator("audio");
  await expect(sound).toBeVisible();
  await expect.poll(() => sound.evaluate((audio: HTMLAudioElement) => audio.duration)).toBeCloseTo(0.1, 2);

  await page.goto("/#/files/Media/data.bin");
  await expect(page.getByText("This file is not plain text, so Eva cannot show it.")).toBeVisible();
  await expect(page.getByRole("region", { name: "File preview" })).toHaveCount(0);

  // The browser holds the whole file, so a very large one keeps the message.
  await page.route("**/api/files?path=Media%2Flandscape.png", (route) =>
    route.fulfill({
      json: {
        kind: "unreadable",
        path: "Media/landscape.png",
        size: 60 * 1024 * 1024,
        reason: "This file is larger than 1 MB, so Eva does not show it.",
        downloadable: true,
      },
    }),
  );
  await page.goto("/#/files/Media/landscape.png");
  await expect(page.getByText("This file is larger than 1 MB, so Eva does not show it.")).toBeVisible();
  await expect(page.getByRole("region", { name: "File preview" })).toHaveCount(0);
});

test("Files: a PDF shows in the browser's viewer, or offers Open in a browser without one (#1064)", async ({
  page,
}) => {
  await logIn(page);
  // The test browser has no PDF viewer, so the page offers Open.
  await page.goto("/#/files/Media/report.pdf");
  const preview = page.getByRole("region", { name: "File preview" });
  await expect(preview.getByRole("status")).toHaveText(
    "This browser cannot show a PDF inside the page. Tap Open to read it.",
  );
  // A PDF in a new tab downloads in the test browser, so the test reads the address that the page opens.
  await page.evaluate(() => {
    const opened: string[] = [];
    (window as unknown as { opened: string[] }).opened = opened;
    window.open = (address?: string | URL) => {
      opened.push(String(address));
      return null;
    };
  });
  await preview.getByRole("button", { name: "Open" }).click();
  expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toEqual([
    expect.stringMatching(/^blob:/),
  ]);
  await preview.getByRole("button", { name: "More actions" }).click();
  await expect(
    page.getByRole("menu", { name: "File actions" }).getByRole("menuitem", { name: "Download" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  // A browser with a viewer shows the PDF inside the page.
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "pdfViewerEnabled", { get: () => true });
  });
  await page.reload();
  const pdf = page.getByRole("region", { name: "File preview" }).locator("object");
  await expect(pdf).toHaveAttribute("type", "application/pdf");
  await expect(pdf).toHaveAttribute("data", /^blob:/);
  // The test browser has no PDF viewer to open a frame, so a frame of its own checks the policy.
  const framed = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        document.addEventListener("securitypolicyviolation", () => resolve("blocked"), { once: true });
        const frame = document.createElement("iframe");
        frame.src = URL.createObjectURL(new Blob(["<p>PDF</p>"], { type: "text/html" }));
        frame.onload = () => resolve("loaded");
        document.body.append(frame);
      }),
  );
  expect(framed).toBe("loaded");

  // A larger PDF keeps its message and its Download button only.
  await page.route("**/api/files?path=Media%2Freport.pdf", (route) =>
    route.fulfill({
      json: {
        kind: "unreadable",
        path: "Media/report.pdf",
        size: 60 * 1024 * 1024,
        reason: "This file is larger than 1 MB, so Eva does not show it.",
        downloadable: true,
      },
    }),
  );
  await page.reload();
  await expect(page.getByText("This file is larger than 1 MB, so Eva does not show it.")).toBeVisible();
  await expect(page.getByRole("region", { name: "File preview" })).toHaveCount(0);
});

test("Files: an SVG shows as an image, and its text shows and edits as before (#1064)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/files/Media/logo.svg");
  const file = page.getByRole("region", { name: "File text" });
  const image = file.getByRole("img", { name: "logo.svg" });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(40);
  await chooseFileView(page, "Raw");
  await expect(file.locator("pre")).toContainText('<rect width="40"');
  await expect(file.locator("pre .code-tag").filter({ hasText: "<rect" })).toHaveCount(1);
  await chooseFileView(page, "Formatted");
  await expect(image).toBeVisible();
  await file.getByRole("button", { name: "Edit" }).click();
  await expect(file.getByRole("textbox", { name: "Text of Media/logo.svg" })).toContainText("<svg");
  // The editor colours the source too (#1393).
  await expect(file.locator(".raw-editor-layer .code-tag").filter({ hasText: "<rect" })).toHaveCount(1);
  await file.getByRole("button", { name: "Cancel" }).click();
});

test("Files: the raw view of a note colours its Markdown and folds each link address, and wrap still works (#1393)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Notes/Formats/field-guide.md");
  const file = page.getByRole("region", { name: "File text" });
  await expect(file.getByRole("heading", { name: "Field guide" })).toBeVisible();
  await chooseFileView(page, "Raw");
  const raw = file.locator("pre.raw-text");
  await expect(raw.locator(".raw-heading").first()).toHaveText("# Field guide\n");
  await expect(raw.locator(".raw-strong").filter({ hasText: "raised beds" })).toHaveCount(1);
  await expect(raw.locator(".raw-quote")).toHaveCount(1);
  await expect(raw.locator(".raw-code-span").filter({ hasText: "dry" })).toHaveCount(1);
  // The code of a fenced block has the colours of its language.
  await expect(raw.locator(".raw-code .code-keyword").filter({ hasText: "def" })).toHaveCount(1);

  // A link address shows as "…" until a tap.
  const fold = raw.getByRole("button", { name: "Show the address" });
  await expect(fold).toHaveText("…");
  // The button keeps the height of its line, also on a phone, so the lines of the text stay even.
  const chip = await fold.boundingBox();
  const lineHeight = await raw.evaluate((element) => Number.parseFloat(getComputedStyle(element).lineHeight));
  expect(chip?.height ?? 0).toBeLessThanOrEqual(lineHeight + 1);
  await fold.click();
  const address = raw.locator(".raw-fold-open");
  await expect(address).toHaveText("https://example.com/weather/forecast-for-the-garden");
  // The shown address is part of its line: it wraps as text does, and pushes no part of the line to a new row.
  const closing = raw
    .locator(".raw-line")
    .filter({ has: page.locator(".raw-fold-open") })
    .locator(".raw-marker", { hasText: ")" });
  const [addressEnd, closingTop] = await Promise.all([
    address.evaluate((element) => [...element.getClientRects()].at(-1)?.top ?? 0),
    closing.evaluate((element) => element.getBoundingClientRect().top),
  ]);
  expect(Math.round(closingTop)).toBe(Math.round(addressEnd));
  // A click on the open address folds it again.
  await address.click();
  await expect(fold).toHaveText("…");
  // The keyboard opens it too.
  await fold.focus();
  await page.keyboard.press("Enter");
  await expect(address).toHaveCount(1);
  await address.click();
  await expect(address).toHaveCount(0);

  // The wrap item of the menu works in the raw view too.
  await expect(raw).toHaveClass(/\bwrap\b/);
  await chooseFileAction(page, "Do not wrap long lines");
  await expect(raw).not.toHaveClass(/\bwrap\b/);
  await chooseFileAction(page, "Wrap long lines");
  await expect(raw).toHaveClass(/\bwrap\b/);
});

test("Files: Edit shows the coloured source of a note while the person types (#1393)", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/files/Notes/Formats/field-guide.md");
  const file = page.getByRole("region", { name: "File text" });
  await file.getByRole("button", { name: "Edit" }).click();
  const editor = file.getByRole("textbox", { name: "Text of Notes/Formats/field-guide.md" });
  await expect(editor).toBeFocused();
  await expect(editor).toHaveAttribute("spellcheck", "false");
  const layer = file.locator(".raw-editor-layer");
  await expect(layer.locator(".raw-heading").first()).toHaveText("# Field guide\n");
  await expect(layer.locator(".raw-front-matter").first()).toHaveText("---\n");
  // The layer lies exactly under the text box, so each coloured glyph sits under its caret place.
  const [box, under] = await Promise.all([editor.boundingBox(), layer.boundingBox()]);
  expect(under).toEqual(box);
  // The editor fills the pane below the bar.
  const pane = await file.boundingBox();
  expect(Math.round((box?.width ?? 0) - (pane?.width ?? 0))).toBe(0);

  await editor.press("Control+End");
  await editor.pressSequentially("\n## Fresh part\n");
  await expect(layer.locator(".raw-heading").filter({ hasText: "## Fresh part" })).toHaveCount(1);
  await expect(file.getByRole("button", { name: "Save" })).toBeEnabled();
  await file.getByRole("button", { name: "Cancel" }).click();
  await expect(file.getByRole("heading", { name: "Field guide" })).toBeVisible();
});

/** True when the middle of `target` shows `target` itself, or a part of it, and no other layer over it. */
async function isOnTop(target: Locator): Promise<boolean> {
  return target.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return hit !== null && element.contains(hit);
  });
}

test("Files: the bar of the editor and its menu stay over the coloured text (#1393)", async ({ page }) => {
  await logIn(page);
  // A low window makes the pane scroll, so the text passes under the bar.
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 1280, height: 420 });
  await page.goto("/#/files/Notes/Formats/field-guide.md");
  const file = page.getByRole("region", { name: "File text" });
  await file.getByRole("button", { name: "Edit" }).click();
  await expect(file.locator(".raw-editor-layer .raw-heading").first()).toBeVisible();
  await file.getByRole("button", { name: "More actions" }).click();
  const items = page.getByRole("menu", { name: "File actions" }).getByRole("menuitem");
  await expect(items.first()).toBeVisible();
  // The menu scrolls in a low window: bring each item into its view first.
  for (const item of await items.all()) {
    await item.scrollIntoViewIfNeeded();
    expect(await isOnTop(item)).toBe(true);
  }
  await page.keyboard.press("Escape");

  const cancel = file.getByRole("button", { name: "Cancel" });
  // The text box scrolls, and its coloured layer follows it.
  const scrolled = await file.locator("textarea.raw-editor-input").evaluate((element) => {
    element.scrollTop = 120;
    return element.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(0);
  expect(await isOnTop(cancel)).toBe(true);
});

test("Files: an open link address is text to select, and a copy of the raw view gives the source once (#1393)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Notes/Formats/field-guide.md");
  const file = page.getByRole("region", { name: "File text" });
  await chooseFileView(page, "Raw");
  const raw = file.locator("pre.raw-text");
  const url = "https://example.com/weather/forecast-for-the-garden";
  const copyOfView = (): Promise<string> =>
    raw.evaluate((element) => {
      const selection = window.getSelection();
      selection?.selectAllChildren(element);
      const text = selection?.toString() ?? "";
      selection?.removeAllRanges();
      return text;
    });
  const times = (text: string): number => text.split(url).length - 1;
  expect(times(await copyOfView())).toBe(1);
  await raw.getByRole("button", { name: "Show the address" }).click();
  const address = raw.locator(".raw-fold-open");
  await expect(address).toHaveText(url);
  expect(times(await copyOfView())).toBe(1);
  // A drag over the open address selects it, and leaves it open.
  const { first, last } = await address.evaluate((element) => {
    const rects = [...element.getClientRects()];
    const start = rects[0];
    const end = rects.at(-1);
    return {
      first: { x: (start?.left ?? 0) + 1, y: (start?.top ?? 0) + (start?.height ?? 0) / 2 },
      last: { x: (end?.right ?? 0) - 1, y: (end?.top ?? 0) + (end?.height ?? 0) / 2 },
    };
  });
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  await page.mouse.move(last.x, last.y, { steps: 5 });
  await page.mouse.up();
  await expect(address).toHaveCount(1);
  const selected = await page.evaluate(() => window.getSelection()?.toString() ?? "");
  expect(selected.length).toBeGreaterThan(url.length - 3);
  expect(url).toContain(selected);
  // It looks like the dim text of an address, not like a link of a web page.
  expect(await address.evaluate((element) => getComputedStyle(element).textDecorationLine)).toBe("none");
});

test("Files: a code file shows its colours in the raw view and in the editor, with no other view (#1393)", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#/files/Notes/Formats/garden.py");
  const file = page.getByRole("region", { name: "File text" });
  await expect(file.locator("pre .code-keyword").filter({ hasText: "def" })).toHaveCount(1);
  await expect(file.locator("pre .code-comment")).toHaveText("# Each bed takes 4.5 liters.");
  // A code file has only its source, so the bar offers no other view.
  await expect(fileViews(page)).toHaveCount(0);

  await file.getByRole("button", { name: "Edit" }).click();
  const editor = file.getByRole("textbox", { name: "Text of Notes/Formats/garden.py" });
  const layer = file.locator(".raw-editor-layer");
  await expect(layer.locator(".code-keyword").filter({ hasText: "def" })).toHaveCount(1);
  await editor.press("Control+End");
  await editor.pressSequentially("# A new note\n");
  await expect(layer.locator(".code-comment").filter({ hasText: "# A new note" })).toHaveCount(1);
  await file.getByRole("button", { name: "Cancel" }).click();
});

test("Files: JSON shows as a tree (#1381), Copy contents puts a text file or an image on the clipboard, and a sound has no such item (issue 738)", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn(page);
  await page.goto("/#/files/Notes/settings.json");
  const file = page.getByRole("region", { name: "File text" });
  const tree = file.locator(".files-tree");
  await expect(tree.getByRole("listitem").filter({ hasText: '"theme"' }).last()).toHaveText('"theme": "dark"');
  await expect(tree.locator(".code-key").first()).toHaveText('"theme"');
  // The copy and the plain text hold the file as on disk.
  await chooseFileAction(page, "Copy contents");
  await expect(file.getByRole("status").filter({ hasText: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('{"theme":"dark","size":2}');
  await chooseFileView(page, "Raw");
  await expect(file.locator("pre")).toHaveText('{"theme":"dark","size":2}');
  await expect(file.locator("pre .code-key")).toHaveText(['"theme"', '"size"']);
  // The text box of the editor copies and wraps by itself (issue 484).
  await file.getByRole("button", { name: "Edit" }).click();
  await file.getByRole("button", { name: "More actions" }).click();
  const menu = page.getByRole("menu", { name: "File actions" });
  await expect(menu.getByRole("menuitem", { name: "Download" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Copy contents" })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: /wrap/ })).toHaveCount(0);
  // The editor shows only the source, so the bar offers no other view.
  await expect(fileViews(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await file.getByRole("button", { name: "Cancel" }).click();

  await page.goto("/#/files/Media/landscape.png");
  const preview = page.getByRole("region", { name: "File preview" });
  await expect(preview.getByRole("img", { name: "landscape.png" })).toBeVisible();
  await preview.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menu", { name: "File actions" }).getByRole("menuitem", { name: "Copy contents" }).click();
  await expect(preview.getByRole("status").filter({ hasText: "Copied" })).toBeVisible();
  const types = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap((item) => item.types));
  expect(types).toContain("image/png");

  await page.goto("/#/files/Media/silence.wav");
  const sound = page.getByRole("region", { name: "File preview" });
  await expect(sound.locator("audio")).toBeVisible();
  await sound.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Download" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Copy contents" })).toHaveCount(0);
});

test("on a special day, EVE greets with that day's eyes, and the tab icon wears them", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-25T12:00:00"));
  await logIn(page);
  await newChat(page);
  const greeting = page.locator(".new-chat");
  await expect(greeting.getByRole("heading", { level: 2 })).toHaveText("Merry Christmas!");
  await expect(greeting.locator(".mk.festive.f-spin")).toBeVisible();
  await expect(greeting.locator(".festive-decoration svg")).toBeVisible();
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", /^data:image\/svg\+xml,/);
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

test("the message box menu polishes the typed text, puts a saved prompt at the cursor, and lists both in Settings (#661)", async ({
  page,
}) => {
  await logIn(page);
  await clickNewChat(page);
  const composer = page.getByLabel("Message").first();
  const menuButton = page.getByRole("button", { name: "Text actions and saved prompts" });
  // Every device shares the unsent text of a new chat, so the run of the other size can leave some.
  await composer.fill("");
  // An empty box has nothing to rewrite, so Polish shows turned off.
  await menuButton.click();
  const polish = page.getByRole("menuitem", { name: "Polish" });
  await expect(polish).toHaveAttribute("aria-disabled", "true");
  // The row says why (#1314).
  await expect(polish.locator(".menu-hint")).toHaveText("Type first");
  await expect(page.getByRole("group", { name: "Text actions" })).toBeVisible();
  await page.keyboard.press("Escape");
  await composer.fill("helo wrld");
  await menuButton.click();
  await page.getByRole("menuitem", { name: "Polish" }).click();
  // The demo engine marks the rewritten text, and Eva sends nothing.
  await expect(composer).toHaveValue("Helo wrld. (polished)");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(composer).toHaveValue("helo wrld");

  await composer.click();
  await composer.press("Control+Home");
  await menuButton.click();
  await page.getByRole("menuitem", { name: "Summary" }).click();
  await expect(composer).toHaveValue("Can you give me a summary of everything that we did so far?helo wrld");
  await composer.fill("");

  await openSettings(page, "Personalize");
  const card = page.getByRole("region", { name: "Message box menu" });
  await expect(card.getByText("Polish", { exact: true })).toBeVisible();
  await expect(card.getByText("Summary", { exact: true })).toBeVisible();
});

/**
 * A voice for the browser of the tests, which has none. It keeps each spoken text, says the first two words of
 * each part at once, and ends a part only when the test asks.
 */
async function useFakeVoice(page: Page): Promise<void> {
  await page.addInitScript(() => {
    interface FakeUtterance {
      text: string;
      lang: string;
      rate: number;
      voice: unknown;
      onboundary: ((event: { name: string; charIndex: number }) => void) | null;
      onend: (() => void) | null;
      onerror: ((event: { error: string }) => void) | null;
    }
    const spoken: string[] = [];
    let current: FakeUtterance | null = null;
    const voice = { voiceURI: "fake-en", name: "Fake English", lang: "en-US", localService: true, default: true };
    class Utterance {
      text: string;
      lang = "";
      rate = 1;
      voice: unknown = null;
      onboundary = null;
      onend = null;
      onerror = null;
      constructor(text: string) {
        this.text = text;
      }
    }
    const synthesis = {
      get speaking() {
        return current !== null;
      },
      pending: false,
      getVoices: () => [voice],
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      speak(utterance: FakeUtterance) {
        spoken.push(utterance.text);
        current = utterance;
        const second = utterance.text.indexOf(" ") + 1;
        setTimeout(() => {
          utterance.onboundary?.({ name: "word", charIndex: 0 });
          if (second > 0) utterance.onboundary?.({ name: "word", charIndex: second });
        }, 0);
      },
      cancel() {
        const canceled = current;
        current = null;
        canceled?.onerror?.({ error: "interrupted" });
      },
    };
    Object.defineProperty(window, "speechSynthesis", { value: synthesis, configurable: true });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: Utterance, configurable: true });
    Object.assign(window, { fakeVoice: { spoken, end: () => current?.onend?.() } });
  });
  // The default engine is Eva's computer (#1350), so the fake voice of the browser reads only with the browser engine.
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const settings = (await response.json()) as { config: { readAloud: object } };
    settings.config.readAloud = { ...settings.config.readAloud, engine: "browser" };
    return route.fulfill({ response, json: settings });
  });
}

/** The texts that the fake voice said, without the silent space that unlocks the voice at a send. */
function spokenTexts(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    (window as unknown as { fakeVoice: { spoken: string[] } }).fakeVoice.spoken.filter((text) => text.trim() !== ""),
  );
}

test("Read aloud reads an answer, shows a bar to move in it, and marks the word that Eva says (#1252)", async ({
  page,
}) => {
  await useFakeVoice(page);
  await logIn(page);
  const title = await newAnsweredChat(page, "Spoken answer");
  const answer = page.locator(".message.answer").first();
  await answer.getByRole("button", { name: "Read aloud" }).click();
  const bar = answer.getByRole("group", { name: "Read aloud" });
  await expect(bar).toBeVisible();
  await expect.poll(async () => (await spokenTexts(page)).join(" ")).toContain(title.split(" ")[0]);
  await expect.poll(() => page.evaluate(() => CSS.highlights.has("eva-read-aloud"))).toBe(true);
  // A drag to the end of the bar reads from the last word.
  const slider = bar.getByRole("slider", { name: "Place in the answer" });
  const last = await slider.getAttribute("max");
  await slider.fill(last ?? "0");
  // The voice waits for the end of the drag.
  expect(await spokenTexts(page)).toHaveLength(1);
  await slider.blur();
  await expect.poll(async () => (await spokenTexts(page)).length).toBeGreaterThan(1);
  await bar.getByRole("button", { name: "Pause" }).click();
  // The button in the actions and the button of the bar both say what a press does.
  await expect(answer.getByRole("button", { name: "Resume" })).toHaveCount(2);
  await bar.getByRole("button", { name: "Stop reading" }).click();
  await expect(bar).toHaveCount(0);
  // The focus goes back to the button of the answer, not to the page.
  await expect(answer.getByRole("button", { name: "Read aloud" })).toBeFocused();
  await expect.poll(() => page.evaluate(() => CSS.highlights.has("eva-read-aloud"))).toBe(false);
});

test("Settings sets the speed of read aloud in the vault, and a reading uses it (#1252)", async ({ page }) => {
  await useFakeVoice(page);
  await logIn(page);
  await page.goto("/#/settings/personalize/read-aloud");
  const card = page.getByRole("region", { name: "Read aloud", exact: true });
  const speed = card.getByRole("group", { name: "Speed" });
  await speed.getByRole("button", { name: "1.5×" }).click();
  try {
    await expect(speed.getByRole("button", { name: "1.5×" })).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(
      page.getByRole("region", { name: "Read aloud", exact: true }).getByRole("button", { name: "1.5×" }),
    ).toHaveAttribute("aria-pressed", "true");
    await newChat(page);
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill(`Faster answer (${test.info().project.name})`);
    await box.press("Control+Enter");
    const answer = page.locator(".message.answer").first();
    await answer.getByRole("button", { name: "Read aloud" }).click();
    await expect(answer.getByRole("combobox", { name: "Speed" })).toHaveValue("1.5");
  } finally {
    // The speed goes back to its default, even after a failure, so no other test hears a faster voice.
    await page.goto("/#/settings/personalize/read-aloud");
    const reset = page
      .getByRole("region", { name: "Read aloud", exact: true })
      .getByRole("button", { name: "1.25×", exact: true });
    await reset.click();
    await expect(reset).toHaveAttribute("aria-pressed", "true");
  }
});

test("Settings shows the browser voices of each language, and plays a sample of a voice (#1269)", async ({ page }) => {
  await useFakeVoice(page);
  await logIn(page);
  await page.goto("/#/settings/personalize/read-aloud");
  const card = page.getByRole("region", { name: "Read aloud", exact: true });
  await expect(
    card.getByRole("group", { name: "Voice" }).getByRole("button", { name: "Browser voice" }),
  ).toHaveAttribute("aria-pressed", "true");
  const english = card.getByRole("group", { name: "Voices" }).locator("details", { hasText: "English" });
  // A closed section names the voice in use.
  await expect(english.locator("summary")).toContainText("Fake English");
  await english.locator("summary").click();
  await expect(english.getByText("In use", { exact: true })).toBeVisible();
  await english.getByRole("button", { name: "Play a sample of Fake English" }).click();
  await expect.poll(async () => (await spokenTexts(page)).join(" ")).toContain("Hello, I am Eva.");
  await expect(english.getByRole("button", { name: "Stop the sample of Fake English" })).toBeVisible();
  await english.getByRole("button", { name: "Stop the sample of Fake English" }).click();
  await expect(english.getByRole("button", { name: "Play a sample of Fake English" })).toBeVisible();
});

test("Read aloud reads the answer to a sent message by itself, when Settings says always (#1252)", async ({ page }) => {
  await useFakeVoice(page);
  await logIn(page);
  await page.goto("/#/settings/personalize/read-aloud");
  const byItself = page.getByRole("region", { name: "Read aloud", exact: true }).getByRole("group", {
    name: "Read by itself",
  });
  await byItself.getByRole("button", { name: "Always" }).click();
  try {
    await expect(byItself.getByRole("button", { name: "Always" })).toHaveAttribute("aria-pressed", "true");
    await newChat(page);
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill(`Unprompted reading (${test.info().project.name})`);
    await box.press("Control+Enter");
    await expect(page.locator(".message.answer").first().getByRole("group", { name: "Read aloud" })).toBeVisible();
    await expect.poll(async () => (await spokenTexts(page)).join(" ")).toContain("Unprompted reading");
  } finally {
    // Back to the default, even after a failure, so no other test hears a typed answer by itself.
    await page.goto("/#/settings/personalize/read-aloud");
    const afterVoiceNote = page
      .getByRole("region", { name: "Read aloud", exact: true })
      .getByRole("group", { name: "Read by itself" })
      .getByRole("button", { name: "After a voice note" });
    await afterVoiceNote.click();
    await expect(afterVoiceNote).toHaveAttribute("aria-pressed", "true");
  }
});

/** 10 ms of silence: the audio of each part that the fake Eva's computer speaks. */
const silentWave = Buffer.from(
  "UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  "base64",
);

test("Read aloud installs Piper, downloads a voice, and reads with Eva's computer, or with the browser for a language with no voice (#1253)", async ({
  page,
}) => {
  await useFakeVoice(page);
  // The demo machine has no Piper, and a test downloads nothing: Eva's side is faked here.
  let installed = false;
  let downloaded = false;
  let hasVoice = true;
  const parts: string[] = [];
  const voices = (): object => ({
    supported: true,
    piper: installed,
    voices: [
      {
        id: "en_US-lessac-medium",
        language: "en",
        name: "Lessac, United States",
        gender: "woman",
        sizeBytes: 63_000_000,
        onDisk: downloaded,
        inUse: downloaded,
      },
      {
        id: "en_GB-alan-medium",
        language: "en",
        name: "Alan, United Kingdom",
        gender: "man",
        sizeBytes: 63_000_000,
        onDisk: false,
        inUse: false,
      },
    ],
    download: null,
    problem: null,
  });
  await page.route("**/api/speech-voices", (route) => route.fulfill({ json: voices() }));
  await page.route("**/api/speech-voices/en_US-lessac-medium", (route) => {
    downloaded = true;
    return route.fulfill({
      json: { ok: true, message: "Read aloud now uses Lessac, United States for this language." },
    });
  });
  await page.route("**/api/speech/install", (route) => {
    installed = true;
    return route.fulfill({
      json: { ok: true, message: "Installed Piper. Download a voice to read aloud on this computer." },
    });
  });
  await page.route("**/api/speech", (route) => {
    const body = route.request().postDataJSON() as { text: string };
    parts.push(body.text);
    return hasVoice
      ? route.fulfill({ body: silentWave, contentType: "audio/wav" })
      : route.fulfill({ status: 409, json: { error: "No voice.", code: "voice_unavailable" } });
  });
  // The engine comes from the settings answer, not from the vault: a vault change would reach the read aloud tests
  // that run at the same time.
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const settings = (await response.json()) as { config: { readAloud: object } };
    settings.config.readAloud = { ...settings.config.readAloud, engine: "local" };
    return route.fulfill({ response, json: settings });
  });
  await logIn(page);
  await page.goto("/#/settings/personalize/read-aloud");
  const card = page.getByRole("region", { name: "Read aloud", exact: true });
  await expect(
    card.getByRole("group", { name: "Voice" }).getByRole("button", { name: "Pre-computed audio" }),
  ).toHaveAttribute("aria-pressed", "true");
  // The voices of the browser give way to the voices of Eva's computer. A language with none warns, open.
  const english = card.getByRole("group", { name: "Voices" }).locator("details", { hasText: "English" });
  await expect(english.locator("summary")).toContainText("No voice");
  await expect(english.getByText("Install Piper, then download one.")).toBeVisible();
  await expect(card.getByText("Fake English")).toHaveCount(0);
  await card.getByRole("button", { name: "Install Piper" }).click();
  await expect(card.getByText("Installed Piper.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Install Piper" })).toHaveCount(0);
  await card.getByRole("button", { name: "Download and use" }).first().click();
  await expect(card.getByText("In use", { exact: true })).toBeVisible();
  await expect(english.locator("summary")).toContainText("Lessac, United States");
  // Each voice says whether it is a woman's or a man's voice (#1286).
  await expect(english.getByText("Woman, 63 MB", { exact: true })).toBeVisible();
  await expect(english.getByText("Man, 63 MB, not downloaded")).toBeVisible();
  // The sample names its voice, so any downloaded voice can play, not only the voice in use.
  await english.getByRole("button", { name: "Play a sample of Lessac, United States" }).click();
  await expect.poll(() => parts.join(" ")).toContain("Hello, I am Eva.");
  // A voice that is not on the computer says why it cannot play.
  const alan = english.getByRole("button", { name: "Play a sample of Alan, United Kingdom" });
  await expect(alan).toHaveAttribute("aria-disabled", "true");
  // Playwright waits for a button with aria-disabled to turn on, so the press is forced, as a person can press it.
  await alan.click({ force: true });
  await expect(english.getByText("The sample did not play: Download this voice first.")).toBeVisible();

  await newChat(page);
  const sent = `Locally spoken answer (${test.info().project.name})`;
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill(sent);
  await box.press("Control+Enter");
  const answer = page.locator(".message.answer").first();
  await answer.getByRole("button", { name: "Read aloud" }).click();
  await expect(answer.getByRole("group", { name: "Read aloud" })).toBeVisible();
  await expect.poll(() => parts.join(" ")).toContain("Locally spoken answer");
  // The audio of each part plays to its end, so the reading finishes with no voice of the browser.
  await expect(answer.getByRole("button", { name: "Read again" }).first()).toBeVisible();
  expect(await spokenTexts(page)).toEqual([]);

  // A language with no voice on Eva's computer reads with the voice of this device.
  hasVoice = false;
  // A new page keeps no audio of an earlier reading.
  await page.reload();
  await answer.getByRole("button", { name: "Read aloud" }).click();
  await expect.poll(async () => (await spokenTexts(page)).join(" ")).toContain("Locally spoken answer");
});

test("Read aloud deletes with one tap the voices of the languages that are off (#1351)", async ({ page }) => {
  const onDisk = new Set(["en_US-lessac-medium", "de_DE-thorsten-medium", "fr_FR-siwis-medium"]);
  const deleted: string[] = [];
  let languages: string[] = [];
  const voice = (id: string, language: string, name: string): object => ({
    id,
    language,
    name,
    gender: "woman",
    sizeBytes: 63_000_000,
    onDisk: onDisk.has(id),
    inUse: onDisk.has(id),
  });
  await page.route("**/api/speech-voices", (route) =>
    route.fulfill({
      json: {
        supported: true,
        piper: true,
        voices: [
          voice("en_US-lessac-medium", "en", "Lessac, United States"),
          voice("de_DE-thorsten-medium", "de", "Thorsten, Germany"),
          voice("fr_FR-siwis-medium", "fr", "Siwis, France"),
        ],
        download: null,
        problem: null,
      },
    }),
  );
  await page.route("**/api/speech-voices/*", (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1) ?? "";
    deleted.push(id);
    onDisk.delete(id);
    return route.fulfill({ json: { ok: true, message: `Deleted the voice ${id}.` } });
  });
  // The settings answer chooses the engine and the languages, so the vault of the other tests stays the same.
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const settings = (await response.json()) as { config: { readAloud: object } };
    settings.config.readAloud = { ...settings.config.readAloud, engine: "local", languages };
    return route.fulfill({ response, json: settings });
  });
  await logIn(page);
  await page.goto("/#/settings/personalize/read-aloud");
  const card = page.getByRole("region", { name: "Read aloud", exact: true });
  const unused = card.getByRole("group", { name: "Voices of languages that are off" });
  // With no language chosen, the languages come from this browser, so another device may read the others.
  await expect(card.getByRole("group", { name: "Voices" })).toBeVisible();
  await expect(unused).toHaveCount(0);
  languages = ["en"];
  await page.reload();
  await expect(unused).toContainText("2 voices of languages that are off take 126 MB.");
  await unused.getByRole("button", { name: "Delete 2 voices" }).click();
  await expect(card.getByText("Deleted 2 voices and freed 126 MB.")).toBeVisible();
  await expect(unused).toHaveCount(0);
  expect(deleted.sort()).toEqual(["de_DE-thorsten-medium", "fr_FR-siwis-medium"]);
});
