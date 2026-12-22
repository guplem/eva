import { expect, test } from "@playwright/test";
import { logIn } from "./support/login.ts";
import { openSettings } from "./support/navigation.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the Settings home page shows Eva's status", async ({ page }) => {
  await logIn(page);
  await openSettings(page);
  const card = page.getByRole("region", { name: "Status" });
  for (const label of ["Version", "This machine", "Chats", "Vault sync", "Phone access", "Problems", "Location"]) {
    await expect(card.getByRole("term").filter({ hasText: label })).toBeVisible();
  }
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
