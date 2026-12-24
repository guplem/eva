import { expect, test, type Locator } from "@playwright/test";
import { logIn } from "./support/login.ts";

/** The small alignments that make the parts of a page read as one set: fields, buttons, pills and the switch. */

async function boxOf(locator: Locator): Promise<{ top: number; right: number; height: number; middle: number }> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("The part does not show.");
  return { top: box.y, right: box.x + box.width, height: box.height, middle: box.y + box.height / 2 };
}

test("a button beside a field is as tall as the field", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/things");
  const form = page.locator(".things-new");
  const field = form.getByRole("textbox");
  await expect(field).toBeVisible();
  const [fieldBox, buttonBox] = [await boxOf(field), await boxOf(form.getByRole("button", { name: "Add" }))];
  expect(Math.abs(fieldBox.height - buttonBox.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(fieldBox.middle - buttonBox.middle)).toBeLessThanOrEqual(1);
});

test("each list searches with the same field: a magnifier in a pill", async ({ page }) => {
  await logIn(page);
  for (const [address, label] of [
    ["/#/things", "Search the Things"],
    ["/#/cases", "Search cases"],
    ["/#/projects", "Search projects"],
  ] as const) {
    await page.goto(address);
    const pill = page.locator("label", { has: page.getByRole("searchbox", { name: label }) });
    await expect(pill.locator(".icon")).toBeVisible();
  }
});

test("the '?' of a card sits on the middle of its title", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/settings/vault");
  const row = page.locator(".title-row", { has: page.getByRole("heading", { name: "Sync", exact: true }) });
  await expect(row).toBeVisible();
  // One read of both boxes: a card above can load late and move the row.
  const apart = await row.evaluate((element) => {
    const middle = (selector: string): number => {
      const box = element.querySelector(selector)?.getBoundingClientRect();
      return box === undefined ? NaN : box.top + box.height / 2;
    };
    return Math.abs(middle("h2") - middle("a"));
  });
  expect(apart).toBeLessThanOrEqual(1);
});

test("the switch slides to its new state", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/files");
  const inside = page.getByRole("switch", { name: "Inside files" });
  await expect(inside).toBeVisible();
  const knob = (): Promise<string> =>
    inside.evaluate((element) => {
      const style = getComputedStyle(element, "::after");
      return `${style.transitionProperty} ${style.transform}`;
    });
  expect(await knob()).toBe("transform none");
  await inside.click();
  await expect.poll(knob).toBe("transform matrix(1, 0, 0, 1, 16, 0)");
});

test("each page has a title of the same size", async ({ page }) => {
  await logIn(page);
  const sizes = new Set<string>();
  for (const [address, name] of [
    ["/#/files", "Vault"],
    ["/#/cases", "Cases"],
    ["/#/settings/vault", "Vault and sync"],
    ["/#/notifications", "Notifications"],
  ] as const) {
    await page.goto(address);
    const title = page.getByRole("heading", { level: 1, name, exact: true });
    await expect(title).toBeVisible();
    sizes.add(await title.evaluate((element) => getComputedStyle(element).fontSize));
  }
  expect([...sizes]).toEqual([test.info().project.name === "phone" ? "18px" : "20px"]);
});

test("a chosen project filter has a tick, and every status fits on one row", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/projects");
  const status = page.getByRole("group", { name: "Status", exact: true });
  await expect(status.getByRole("button", { name: "Active" }).locator(".choice-tick")).toBeVisible();
  await expect(status.getByRole("button", { name: "Paused" }).locator(".choice-tick")).toHaveCount(0);
  for (const name of ["Paused", "Closed"]) await status.getByRole("button", { name }).click();
  await expect(status.locator(".choice-tick")).toHaveCount(3);
  // `offsetTop` ignores the scale of a pressed button.
  const tops = await status
    .getByRole("button")
    .evaluateAll((chips) => chips.map((chip) => (chip as HTMLElement).offsetTop));
  expect(new Set(tops).size).toBe(1);
});

test("a checked box shows its tick, also with forced colours", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/eva-work");
  const box = page.getByRole("checkbox", { name: "Show completed" });
  const tick = (): Promise<string> =>
    box.evaluate((element) => {
      const [fill, mark] = [getComputedStyle(element, "::before"), getComputedStyle(element, "::after")];
      return `${mark.opacity} ${mark.backgroundColor === fill.backgroundColor ? "hidden" : "seen"}`;
    });
  await box.check();
  await expect.poll(tick).toBe("1 seen");
  await page.emulateMedia({ forcedColors: "active" });
  await expect.poll(tick).toBe("1 seen");
  await box.uncheck();
  await expect.poll(tick).toMatch(/^0 /);
});

test("on a phone, the index of a Settings page is one row that follows the open card", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "A computer shows the index in the side list.");
  await logIn(page);
  await page.goto("/#/settings/vault");
  const row = page.locator(".page-index-row");
  const chips = row.getByRole("button");
  await expect(chips.first()).toBeVisible();
  const tops = await chips.evaluateAll((all) => all.map((chip) => chip.getBoundingClientRect().top));
  expect(new Set(tops).size).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.goto("/#/settings/vault/vault-structure");
  const open = row.getByRole("button", { name: "Vault structure" });
  await expect(open).toHaveAttribute("aria-current", "location");
  // The page scrolls down to its card, so only the place across the screen counts.
  const across = async (): Promise<boolean> => {
    const box = await open.boundingBox();
    return box !== null && box.x >= 0 && box.x + box.width <= 375;
  };
  await expect.poll(across).toBe(true);
});

test("a quiet danger button is red, and a button that is turned off looks turned off", async ({ page }) => {
  await logIn(page);
  await page.goto("/#/settings/personalize/widgets");
  const card = page.getByRole("region", { name: "Widgets", exact: true });
  const colorOf = (locator: Locator): Promise<string> => locator.evaluate((element) => getComputedStyle(element).color);
  const opacityOf = (locator: Locator): Promise<string> =>
    locator.evaluate((element) => getComputedStyle(element).opacity);
  const remove = card.getByRole("button", { name: "Remove" }).first();
  const bad = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("span"));
    probe.style.color = "var(--bad)";
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  });
  expect(await colorOf(remove)).toBe(bad);
  // The address is empty, so there is nothing to add.
  const add = card.getByRole("button", { name: "Add", exact: true });
  await expect(add).toHaveAttribute("aria-disabled", "true");
  expect(await opacityOf(add)).toBe("0.5");
  await card.getByLabel("Add a widget").fill("https://github.com/example/widget");
  await expect.poll(() => opacityOf(add)).toBe("1");
});
