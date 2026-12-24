import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { routeEvents } from "./support/events.ts";
import { restingBottom } from "./support/layout.ts";
import { logIn, token } from "./support/login.ts";

// A route handler can still run as its test ends, and its error then fails the next test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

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

test("a login with no connection does not blame the token", async ({ page }) => {
  // First the network is down. Then a proxy answers for an Eva that is down.
  let isProxy = false;
  await page.route("**/api/login", (route) => (isProxy ? route.fulfill({ status: 502, body: "" }) : route.abort()));
  await page.goto("/");
  await page.getByLabel(/Token/).fill("e2e-demo-token");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("alert")).toContainText("Eva did not answer.");
  isProxy = true;
  const answer = page.waitForResponse("**/api/login");
  await page.getByRole("button", { name: "Log in" }).click();
  await answer;
  await expect(page.getByRole("alert")).toContainText("Eva did not answer.");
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
