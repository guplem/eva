import { expect, test, type Locator } from "@playwright/test";
import { logIn } from "./support/login.ts";
import { openSettings } from "./support/navigation.ts";
import { openProjects } from "./support/projects.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Settings: Use Eva from any device installs Tailscale, then shares the address", async ({ page, context }) => {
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
  // "Copied" goes away again, so a second copy shows that it worked too.
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await section.getByRole("button", { name: "Copy" }).click();
  await expect(section.getByRole("button", { name: "Copied" })).toBeVisible();
  await expect(section.getByRole("button", { name: "Copy", exact: true })).toBeVisible();
});

test("Settings: Log out every device ends this login too", async ({ page }) => {
  await logIn(page);
  await openSettings(page, "Devices");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Log out every device" }).click();
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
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
  await expect(rows.nth(0)).toContainText("Runs Telegram and Eva's work · Eva 1.3.0");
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
