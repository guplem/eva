import { expect, test } from "@playwright/test";
import { chatIdNamed, newAnsweredChat, newChat } from "./support/chat.ts";
import { logIn } from "./support/login.ts";
import { chooseFromMore, openList, openSettings } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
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

test("the Chats badge counts the approvals that wait, and Settings sits at the foot of the rail", async ({ page }) => {
  await page.route("**/api/approvals", (route) =>
    route.fulfill({ json: [{ requestId: "r1", sessionId: "s1", toolName: "Bash", summary: "ls" }] }),
  );
  // A window tall enough for every entry, so the gap above Settings shows. A low window scrolls: see the 500 px test.
  if (test.info().project.name === "desktop") await page.setViewportSize({ width: 1280, height: 900 });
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

test("the rail shows the ten destinations, with Settings at its foot (#911)", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "The rail is for a computer.");
  await logIn(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.locator(".nav-button .nav-label")).toHaveText([
    "Chats",
    "Files",
    "Projects",
    "Cases",
    "Things",
    "Eva's work",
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
  await computer.getByRole("link", { name: "Open Eva's work" }).click();
  await expect(nav.getByRole("button", { name: "Eva's work" })).toHaveAttribute("aria-current", "page");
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

test("a broken address, such as a link that a message cut, opens a page and never an empty screen", async ({
  page,
}) => {
  await logIn(page);
  for (const address of [
    "#/projects/caf%C3",
    "#/chats/%E0",
    "#/chat/%E0",
    "#/eva-work/a%2",
    "#/settings/engines/%E0",
  ]) {
    await page.goto(`/${address}`);
    await page.reload();
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  }
});

test("a first read that fails tries again, so the page does not load for ever", async ({ page }) => {
  await logIn(page);
  let reads = 0;
  await page.route("**/api/sessions", async (route) => {
    reads += 1;
    if (reads === 1) return route.fulfill({ status: 503, json: { error: "Eva starts." } });
    return route.fallback();
  });
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  expect(reads).toBeGreaterThan(1);
});

test("Tab stays in an open dialog, and a close gives the focus back to its opener", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await logIn(page);
  await page.goto("/#/things");
  const opener = page.getByRole("button", { name: /^Filters/ });
  await opener.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  // From the last part to the first, and back.
  await page.keyboard.press("Tab");
  await expect(dialog.locator(":focus")).toHaveCount(1);
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).not.toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});
