import { expect, test } from "@playwright/test";
import { newAnsweredChat, newChat } from "./support/chat.ts";
import { expectSmallPills, tapHeights } from "./support/layout.ts";
import { logIn } from "./support/login.ts";
import { clickNewChat, openList, openSettings } from "./support/navigation.ts";
import { newProjectChat, openExampleApp, projectsButton } from "./support/projects.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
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
    const work = phone.getByRole("switch", { name: "Eva's work" });
    await expect(work).toHaveAttribute("aria-disabled", "true");
    // Playwright waits for a control with aria-disabled to turn on, so the press must force it.
    await work.scrollIntoViewIfNeeded();
    await work.click({ force: true });
    await expect(phone.getByRole("status")).toContainText("at most 4 entries");
    await expect(work).toHaveAttribute("aria-checked", "false");
    await expect(tabs.getByRole("button", { name: "Eva's work" })).toHaveCount(0);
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
    await expect(phone.getByRole("button", { name: "Move Eva's work up" })).toHaveCount(0);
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

test("a narrow window on a computer keeps its tab bar while the person types", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "This check is for the phone size only.");
  await logIn(page);
  await newChat(page);
  await page.getByLabel("Message").first().focus();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});
