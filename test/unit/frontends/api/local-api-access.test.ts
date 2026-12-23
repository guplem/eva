import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DeviceLoginEvent, DeviceLoginRequest } from "../../../../src/core/remote-access/device-logins.ts";
import { startLocalApi } from "../../../../src/frontends/api/local-api.ts";
import { api, call, eva, headers, json, token, useLocalApiFixture } from "../../../support/local-api-fixture.ts";

useLocalApiFixture();
describe("guards", () => {
  test("listens on the loopback address only", () => {
    expect(api.url).toStartWith("http://127.0.0.1:");
  });

  test("refuses a request with no token or a wrong token", async () => {
    expect((await call("/api/status", { headers: {} })).status).toBe(401);
    expect((await call("/api/status", { headers: { authorization: "Bearer wrong" } })).status).toBe(401);
  });

  test("accepts the token as a cookie, for the web UI", async () => {
    expect((await call("/api/status", { headers: { cookie: `eva_token=${token}` } })).status).toBe(200);
  });

  test("refuses an unknown Host, against DNS rebinding", async () => {
    expect((await call("/api/status", { headers: headers({ host: "attacker.example" }) })).status).toBe(403);
    const remote = headers({ host: "eva.example-tailnet.ts.net", "tailscale-user-login": "owner@example.com" });
    expect((await call("/api/status", { headers: remote })).status).toBe(200);
  });

  test("refuses a foreign Origin, against cross-site requests", async () => {
    const response = await call("/api/sessions", {
      method: "POST",
      body: { mode: "assistant" },
      headers: headers({ origin: "https://attacker.example" }),
    });
    expect(response.status).toBe(403);
  });

  test("refuses a page on another local port, which shares the host name and the cookie", async () => {
    const port = new URL(api.url).port;
    const otherPort = await call("/api/sessions", {
      method: "POST",
      body: { mode: "assistant" },
      headers: headers({ origin: "http://127.0.0.1:3000", cookie: `eva_token=${token}` }),
    });
    expect(otherPort.status).toBe(403);
    const sameOrigin = await call("/api/status", { headers: headers({ origin: `http://127.0.0.1:${port}` }) });
    expect(sameOrigin.status).toBe(200);
  });

  test("a Tailscale identity alone never authenticates: a forged header on 127.0.0.1 gets a 401", async () => {
    // Any program on the machine can send these headers, also an agent that Eva runs.
    const forged = { host: "eva.example-tailnet.ts.net", "tailscale-user-login": "owner@example.com" };
    expect((await call("/api/status", { headers: forged })).status).toBe(401);
    expect(
      (await call("/api/approvals/any", { method: "POST", body: { answer: "allow" }, headers: forged })).status,
    ).toBe(401);
    expect(
      (await call("/api/status", { headers: { ...forged, "tailscale-user-login": "stranger@example.com" } })).status,
    ).toBe(403);
    expect((await call("/api/status", { headers: { "tailscale-user-login": "owner@example.com" } })).status).toBe(401);
    expect((await call("/api/status", { headers: { host: "eva.example-tailnet.ts.net" } })).status).toBe(403);
  });

  test("a refused Tailscale account learns which account it is, and how to let it in (#322)", async () => {
    // The page itself loads before any login; its first read gets the reason, and shows it.
    const stranger = { host: "eva.example-tailnet.ts.net", "tailscale-user-login": "stranger@example.com" };
    const refused = await call("/api/sessions", { headers: stranger });
    expect(refused.status).toBe(403);
    const body = (await refused.json()) as { error: string; code: string };
    expect(body.code).toBe("tailscale_account_refused");
    expect(body.error).toContain("stranger@example.com");
    expect(body.error).toContain("eva setup");
  });
});

describe("device login", () => {
  const tailnet = { host: "eva.example-tailnet.ts.net", "tailscale-user-login": "owner@example.com" };
  let asked: DeviceLoginRequest[];

  function attachApprover(canApprove = true): void {
    eva.deviceLogins.attachApprover({
      name: "Telegram",
      canApprove: () => canApprove,
      ask: (request) => asked.push(request),
    });
  }

  async function requestLogin(extra: Record<string, string> = {}): Promise<Response> {
    return call("/api/login/device", { method: "POST", headers: { ...tailnet, ...extra } });
  }

  /** Runs the whole flow, and returns the `set-cookie` header of the answer that allowed the device. */
  async function allowedCookie(extra: Record<string, string> = {}): Promise<string> {
    const request = await json<DeviceLoginRequest>(await requestLogin(extra));
    eva.deviceLogins.answer(request.id, "allow");
    const answer = await call(`/api/login/device/${request.id}`, { headers: { ...tailnet, ...extra } });
    return answer.headers.get("set-cookie") ?? "";
  }

  function deviceCookieOf(setCookie: string): string {
    return /eva_device=[^;]+/.exec(setCookie)?.[0] ?? "";
  }

  beforeEach(() => {
    asked = [];
  });

  test("an allowed account asks, the owner allows, and the page gets a strict, HTTP-only device cookie for a year", async () => {
    attachApprover();
    const created = await requestLogin();
    expect(created.status).toBe(201);
    const request = await json<DeviceLoginRequest>(created);
    expect(request.account).toBe("owner@example.com");
    expect(asked.map((entry) => entry.code)).toEqual([request.code]);
    expect(await json<unknown>(await call(`/api/login/device/${request.id}`, { headers: tailnet }))).toEqual({
      state: "pending",
    });
    eva.deviceLogins.answer(request.id, "allow");
    const allowed = await call(`/api/login/device/${request.id}`, { headers: tailnet });
    expect(await json<unknown>(allowed)).toEqual({ state: "allowed" });
    const setCookie = allowed.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("eva_device=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    expect(setCookie).toContain(`Max-Age=${String(365 * 24 * 60 * 60)}`);
    expect(setCookie).not.toContain("Secure");
    const cookie = deviceCookieOf(setCookie);
    expect((await call("/api/status", { headers: { ...tailnet, cookie } })).status).toBe(200);
    expect((await call("/api/status", { headers: { cookie } })).status).toBe(200);
    expect((await call("/api/status", { headers: { ...tailnet, cookie: "eva_device=forged" } })).status).toBe(401);
  });

  test("behind HTTPS the device cookie is Secure", async () => {
    attachApprover();
    expect(await allowedCookie({ "x-forwarded-proto": "https" })).toContain("Secure");
  });

  test("a denied request gives no cookie", async () => {
    attachApprover();
    const request = await json<DeviceLoginRequest>(await requestLogin());
    eva.deviceLogins.answer(request.id, "deny");
    const denied = await call(`/api/login/device/${request.id}`, { headers: tailnet });
    expect(await json<unknown>(denied)).toEqual({ state: "denied" });
    expect(denied.headers.get("set-cookie")).toBeNull();
  });

  test("only an allowed Tailscale account on the tailnet name may ask", async () => {
    attachApprover();
    const noAccount = { host: "eva.example-tailnet.ts.net" };
    expect((await call("/api/login/device", { method: "POST", headers: noAccount })).status).toBe(403);
    expect((await requestLogin({ "tailscale-user-login": "stranger@example.com" })).status).toBe(403);
    expect((await call("/api/login/device/unknown", { headers: noAccount })).status).toBe(403);
    expect((await call("/api/login/device", { method: "PUT", headers: tailnet })).status).toBe(404);
    expect(asked).toEqual([]);
  });

  test("a bad escape in the login id is the client's fault: 400, not a crash", async () => {
    const answer = await call("/api/login/device/%E0", { headers: {} });
    expect(answer.status).toBe(400);
    expect(await json<unknown>(answer)).toEqual({ error: "The address is invalid." });
  });

  test("the page on Eva's own computer asks too, only the terminal answers, and only that browser collects the cookie", async () => {
    attachApprover();
    // Telegram alone cannot answer: any local program can make this request.
    expect((await call("/api/login/device", { method: "POST", headers: {} })).status).toBe(409);
    eva.deviceLogins.attachApprover({
      name: "terminal",
      servesThisComputer: true,
      canApprove: () => true,
      ask: () => undefined,
    });
    const created = await call("/api/login/device", { method: "POST", headers: {} });
    expect(created.status).toBe(201);
    const request = await json<DeviceLoginRequest>(created);
    expect(request.account).toBe("this computer");
    expect(request.approvers).toEqual(["terminal"]);
    expect(asked).toEqual([]);
    eva.deviceLogins.answer(request.id, "allow");
    const stolen = await call(`/api/login/device/${request.id}`, { headers: tailnet });
    expect(await json<unknown>(stolen)).toEqual({ state: "expired" });
  });

  test("a forwarded request is never this computer, even with a local host name", async () => {
    eva.deviceLogins.attachApprover({
      name: "terminal",
      servesThisComputer: true,
      canApprove: () => true,
      ask: () => undefined,
    });
    const forwarded = await call("/api/login/device", { method: "POST", headers: { "x-forwarded-for": "100.64.0.9" } });
    expect(forwarded.status).toBe(403);
  });

  test("only the token allows a device, never a device login: a lost phone cannot let more in", async () => {
    attachApprover();
    const cookie = deviceCookieOf(await allowedCookie());
    const request = await json<DeviceLoginRequest>(await requestLogin());
    const refused = await call("/api/devices/allow", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: { code: request.code },
    });
    expect(refused.status).toBe(403);
    expect(await json<unknown>(await call(`/api/login/device/${request.id}`, { headers: tailnet }))).toEqual({
      state: "pending",
    });
  });

  test("the terminal allows a device with its code, through the token", async () => {
    attachApprover();
    const request = await json<DeviceLoginRequest>(await requestLogin());
    const unknown = await call("/api/devices/allow", { method: "POST", body: { code: "ZZZZ" } });
    expect(unknown.status).toBe(404);
    const allowed = await call("/api/devices/allow", { method: "POST", body: { code: request.code } });
    expect(allowed.status).toBe(200);
    const body = await allowed.text();
    expect(JSON.parse(body)).toEqual({ label: expect.stringContaining("owner@example.com") as string });
    const collected = await call(`/api/login/device/${request.id}`, { headers: tailnet });
    expect(await json<unknown>(collected)).toEqual({ state: "allowed" });
    expect(body).not.toContain(deviceCookieOf(collected.headers.get("set-cookie") ?? "").slice("eva_device=".length));
    expect((await call("/api/devices/allow", { method: "POST", headers: {}, body: { code: "ZZZZ" } })).status).toBe(
      401,
    );
  });

  test("a login link from the terminal logs in a browser on this computer once, with no code (#407)", async () => {
    const created = await call("/api/devices/link", { method: "POST", body: {} });
    expect(created.status).toBe(201);
    const { secret } = await json<{ secret: string; expiresAt: string }>(created);
    const redeem = (extra: Record<string, string>, body: unknown = { secret }): Promise<Response> =>
      call("/api/login/link", {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": "Example Browser", ...extra },
        body,
      });
    // A request through Tailscale is not on this computer, whatever the link.
    expect((await redeem(tailnet)).status).toBe(403);
    expect((await redeem({ "x-forwarded-for": "100.64.0.9" })).status).toBe(403);
    expect((await redeem({}, { secret: "wrong" })).status).toBe(401);
    expect((await redeem({}, { nothing: true })).status).toBe(400);
    const loggedIn = await redeem({});
    expect(loggedIn.status).toBe(204);
    const cookie = deviceCookieOf(loggedIn.headers.get("set-cookie") ?? "");
    expect((await call("/api/status", { headers: { cookie } })).status).toBe(200);
    expect(eva.deviceLogins.list(null).map((device) => device.label)).toEqual(["this computer, Example Browser"]);
    // Single use: a reload of the page, or another program, gets nothing.
    expect((await redeem({})).status).toBe(401);
  });

  test("only the token makes a login link: a device login or no login cannot", async () => {
    attachApprover();
    const cookie = deviceCookieOf(await allowedCookie());
    const asDevice = await call("/api/devices/link", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: {},
    });
    expect(asDevice.status).toBe(403);
    expect((await call("/api/devices/link", { method: "POST", headers: {}, body: {} })).status).toBe(401);
  });

  test("another account cannot collect the cookie of a request", async () => {
    const shared = startLocalApi({
      eva,
      port: 0,
      token,
      extraHosts: ["eva.example-tailnet.ts.net"],
      allowedTailscaleIdentities: ["owner@example.com", "partner@example.com"],
    });
    try {
      attachApprover();
      const created = await fetch(`${shared.url}/api/login/device`, { method: "POST", headers: tailnet });
      const request = await json<DeviceLoginRequest>(created);
      eva.deviceLogins.answer(request.id, "allow");
      const stolen = await fetch(`${shared.url}/api/login/device/${request.id}`, {
        headers: { ...tailnet, "tailscale-user-login": "partner@example.com" },
      });
      expect(await json<unknown>(stolen)).toEqual({ state: "expired" });
      expect(stolen.headers.get("set-cookie")).toBeNull();
    } finally {
      shared.stop();
    }
  });

  test("with no approver that can ask, the page learns why and falls back to the token", async () => {
    const refused = await requestLogin();
    expect(refused.status).toBe(409);
    expect((await json<{ error: string }>(refused)).error).toContain("Log in with the token");
    attachApprover(false);
    expect((await requestLogin()).status).toBe(409);
  });

  test("too many requests in 10 minutes are refused with a 429", async () => {
    attachApprover();
    for (let count = 0; count < 5; count += 1) expect((await requestLogin()).status).toBe(201);
    expect((await requestLogin()).status).toBe(429);
    expect(asked).toHaveLength(5);
  });

  test("logout clears both cookies and logs the device out", async () => {
    attachApprover();
    const cookie = deviceCookieOf(await allowedCookie());
    const logout = await call("/api/logout", { method: "POST", headers: { cookie } });
    expect(logout.status).toBe(204);
    const cleared = logout.headers.getSetCookie();
    expect(cleared.some((line) => line.startsWith("eva_token=;") && line.includes("Max-Age=0"))).toBe(true);
    expect(cleared.some((line) => line.startsWith("eva_device=;") && line.includes("Max-Age=0"))).toBe(true);
    expect((await call("/api/status", { headers: { cookie } })).status).toBe(401);
  });

  test("a device login may save a project's details: they are vault content, not a machine setting", async () => {
    attachApprover();
    const device = { cookie: deviceCookieOf(await allowedCookie()), "content-type": "application/json" };
    const path = "/api/projects/2025-03-02-1015-example-app";
    const { version } = await json<{ version: string }>(await call(`${path}/file`, { headers: device }));
    const saved = await call(`${path}/details`, {
      method: "PUT",
      headers: device,
      body: { version, title: "From the phone", status: "active", tags: [], repos: [] },
    });
    expect(saved.status).toBe(200);
  });

  // The owner's choice in #137: an allowed device has the same control as the console.
  test("a device login changes every setting, machine and trust settings included", async () => {
    attachApprover();
    const cookie = deviceCookieOf(await allowedCookie());
    const device = { cookie, "content-type": "application/json" };
    for (const change of [
      { timeZone: "Europe/Madrid", projectRoots: ["/work"], sync: { sweepSeconds: 30 } },
      { remoteAccess: { allowedTailscaleIdentities: ["owner@example.com"] } },
      { trust: { trustedRepositoryOwners: ["me"] } },
    ]) {
      const saved = await call("/api/settings", { method: "PUT", headers: device, body: change });
      expect(saved.status).toBe(200);
    }
    expect(eva.settings.public().config.trust.trustedRepositoryOwners).toEqual(["me"]);
  });

  test("a device login replaces and removes a token", async () => {
    attachApprover();
    const device = { cookie: deviceCookieOf(await allowedCookie()), "content-type": "application/json" };
    const replaced = await call("/api/secrets/claudeOauthToken", {
      method: "PUT",
      headers: device,
      body: { value: "sk-ant-oat-new-token" },
    });
    expect(replaced.status).toBe(200);
    expect(eva.settings.public().secretsSet.claudeOauthToken).toBe(true);
    expect((await call("/api/secrets/claudeOauthToken", { method: "DELETE", headers: device })).status).toBe(200);
    expect(eva.settings.public().secretsSet.claudeOauthToken).toBe(false);
  });

  test("Log out every device ends every device login, and needs a login itself", async () => {
    attachApprover();
    const first = deviceCookieOf(await allowedCookie());
    const second = deviceCookieOf(await allowedCookie());
    expect((await call("/api/devices", { method: "DELETE", headers: {} })).status).toBe(401);
    const removed = await call("/api/devices", { method: "DELETE", headers: { cookie: first } });
    expect(await json<unknown>(removed)).toEqual({ removed: 2 });
    expect((await call("/api/status", { headers: { cookie: first } })).status).toBe(401);
    expect((await call("/api/status", { headers: { cookie: second } })).status).toBe(401);
  });

  /** A logged-in page with its event socket open, and the events it gets. */
  async function openPage(cookie: string): Promise<{ events: DeviceLoginEvent[]; socket: WebSocket }> {
    const events: DeviceLoginEvent[] = [];
    const socket = new WebSocket(`${api.url.replace("http", "ws")}/api/events?devices`, {
      headers: { cookie },
    } as unknown as string[]);
    openSockets.push(socket);
    socket.addEventListener("message", (message) => events.push(JSON.parse(String(message.data)) as DeviceLoginEvent));
    await new Promise<void>((resolve) => socket.addEventListener("open", () => resolve()));
    return { events, socket };
  }

  async function until(condition: () => boolean): Promise<void> {
    for (let tries = 0; tries < 200; tries += 1) {
      if (condition()) return;
      await Bun.sleep(10);
    }
    throw new Error("The condition did not come true in 2 seconds.");
  }

  // A socket left open by a failed test would keep the page approver ready for the next test.
  let openSockets: WebSocket[] = [];
  afterEach(() => {
    for (const socket of openSockets) socket.close();
    openSockets = [];
  });

  test("removing a device closes its open page, which then stops being an approver", async () => {
    attachApprover();
    const phone = deviceCookieOf(await allowedCookie({ "user-agent": "a phone" }));
    const laptop = deviceCookieOf(await allowedCookie({ "user-agent": "a laptop" }));
    const phonePage = await openPage(phone);
    const laptopPage = await openPage(laptop);
    let phoneClosed = false;
    phonePage.socket.addEventListener("close", () => {
      phoneClosed = true;
    });
    const listed = await json<{ id: string; current: boolean }[]>(
      await call("/api/devices", { headers: { cookie: laptop } }),
    );
    const phoneId = listed.find((device) => !device.current)?.id ?? "";
    expect((await call(`/api/devices/${phoneId}`, { method: "DELETE", headers: { cookie: laptop } })).status).toBe(204);
    await until(() => phoneClosed);
    expect(laptopPage.socket.readyState).toBe(WebSocket.OPEN);
    expect((await call("/api/devices", { method: "DELETE", headers: { cookie: laptop } })).status).toBe(200);
    await until(() => laptopPage.socket.readyState === WebSocket.CLOSED);
  });

  test("a token page stays open when every device logs out", async () => {
    const page = await openPage(`eva_token=${token}`);
    expect((await call("/api/devices", { method: "DELETE" })).status).toBe(200);
    await Bun.sleep(50);
    expect(page.socket.readyState).toBe(WebSocket.OPEN);
  });

  test("a request from Eva's own computer never reaches the page: only the terminal answers it", async () => {
    eva.deviceLogins.attachApprover({
      name: "terminal",
      servesThisComputer: true,
      canApprove: () => true,
      ask: () => undefined,
    });
    const page = await openPage(`eva_token=${token}`);
    const created = await call("/api/login/device", { method: "POST", headers: {} });
    expect(created.status).toBe(201);
    const request = await json<DeviceLoginRequest>(created);
    expect(request.approvers).toEqual(["terminal"]);
    expect(await json<unknown>(await call("/api/devices/requests"))).toEqual([]);
    expect(
      (await call(`/api/devices/requests/${request.id}`, { method: "POST", body: { answer: "allow" } })).status,
    ).toBe(404);
    expect(page.events).toEqual([]);
  });

  test("the page cannot answer a request that it was not asked", async () => {
    attachApprover();
    const request = await json<DeviceLoginRequest>(await requestLogin());
    const answered = await call(`/api/devices/requests/${request.id}`, { method: "POST", body: { answer: "allow" } });
    expect(answered.status).toBe(404);
    expect(await json<unknown>(await call(`/api/login/device/${request.id}`, { headers: tailnet }))).toEqual({
      state: "pending",
    });
  });

  test("the device list redacts a secret in a label", async () => {
    attachApprover();
    const secretShaped = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    await allowedCookie({ "user-agent": `a browser ${secretShaped}` });
    const listed = JSON.stringify(await json<unknown>(await call("/api/devices")));
    expect(listed).toContain("[redacted]");
    expect(listed).not.toContain(secretShaped);
  });

  test("an allowed device's open page gets the request with its code, and allows it", async () => {
    attachApprover();
    const cookie = deviceCookieOf(await allowedCookie());
    asked = [];
    const page = await openPage(cookie);
    const request = await json<DeviceLoginRequest>(await requestLogin({ "user-agent": "a new phone" }));
    await until(() => page.events.length > 0);
    expect(page.events).toEqual([{ kind: "device_login_request", request }]);
    const waiting = await call("/api/devices/requests", { headers: { cookie } });
    expect(await json<unknown>(waiting)).toEqual([request]);
    const answered = await call(`/api/devices/requests/${request.id}`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: { answer: "allow" },
    });
    expect(answered.status).toBe(204);
    await until(() => page.events.length > 1);
    expect(page.events[1]).toEqual({ kind: "device_login_settled", id: request.id, answer: "allow" });
    expect(await json<unknown>(await call(`/api/login/device/${request.id}`, { headers: tailnet }))).toEqual({
      state: "allowed",
    });
    expect(await json<unknown>(await call("/api/devices/requests", { headers: { cookie } }))).toEqual([]);
    page.socket.close();
  });

  test("the page approves only while a logged-in page has its socket open", async () => {
    const refused = await requestLogin();
    expect(refused.status).toBe(409);
    expect((await json<{ code: string }>(refused)).code).toBe("device_login_unavailable");
    const page = await openPage(`eva_token=${token}`);
    expect((await requestLogin()).status).toBe(201);
    page.socket.close();
    await until(() => !eva.deviceLogins.canApprove());
    expect((await requestLogin()).status).toBe(409);
  });

  test("a socket that shows no device requests, such as eva chat, is no approver", async () => {
    const chat = new WebSocket(`${api.url.replace("http", "ws")}/api/events`, {
      headers: headers(),
    } as unknown as string[]);
    await new Promise<void>((resolve) => chat.addEventListener("open", () => resolve()));
    expect(eva.deviceLogins.canApprove()).toBe(false);
    chat.close();
  });

  test("an answer to a request that no longer waits, or with no login, changes nothing", async () => {
    const page = await openPage(`eva_token=${token}`);
    const request = await json<DeviceLoginRequest>(await requestLogin());
    const path = `/api/devices/requests/${request.id}`;
    expect((await call(path, { method: "POST", headers: {}, body: { answer: "allow" } })).status).toBe(401);
    expect((await call(path, { method: "POST", body: { answer: "maybe" } })).status).toBe(400);
    expect((await call(path, { method: "POST", body: { answer: "deny" } })).status).toBe(204);
    const again = await call(path, { method: "POST", body: { answer: "allow" } });
    expect(again.status).toBe(404);
    expect(await json<unknown>(await call(`/api/login/device/${request.id}`, { headers: tailnet }))).toEqual({
      state: "denied",
    });
    page.socket.close();
  });

  test("Settings lists the devices, marks the caller's, and removes only one", async () => {
    attachApprover();
    const phone = deviceCookieOf(await allowedCookie({ "user-agent": "a phone" }));
    const laptop = deviceCookieOf(await allowedCookie({ "user-agent": "a laptop" }));
    expect((await call("/api/devices", { headers: {} })).status).toBe(401);
    const listed = await json<{ id: string; label: string; createdAt: string; current: boolean }[]>(
      await call("/api/devices", { headers: { cookie: laptop } }),
    );
    expect(listed.map(({ label, current }) => ({ label, current }))).toEqual([
      { label: "owner@example.com, a phone", current: false },
      { label: "owner@example.com, a laptop", current: true },
    ]);
    const phoneId = listed[0]?.id ?? "";
    expect((await call("/api/devices/0000000000000000", { method: "DELETE" })).status).toBe(404);
    expect((await call(`/api/devices/${phoneId}`, { method: "DELETE", headers: { cookie: laptop } })).status).toBe(204);
    expect((await call("/api/status", { headers: { cookie: phone } })).status).toBe(401);
    expect((await call("/api/status", { headers: { cookie: laptop } })).status).toBe(200);
  });

  test("only a device that typed the vault password reads an encrypted file, never the local API token (#707)", async () => {
    attachApprover();
    const cookie = deviceCookieOf(await allowedCookie());
    const vaultPath = eva.status().vaultPath ?? "";
    writeFileSync(join(vaultPath, ".env.local"), "API_KEY=sk-example\n");
    const password = { password: "correct horse battery" };
    const device = { cookie, "content-type": "application/json" };
    // The token cannot choose the password either.
    expect((await call("/api/vault/secrets/password", { method: "POST", body: password })).status).toBe(403);
    const set = await call("/api/vault/secrets/password", { method: "POST", body: password, headers: device });
    expect(set.status).toBe(200);
    expect(readFileSync(join(vaultPath, ".env.local"), "utf8")).not.toContain("sk-example");
    // The local API token can neither unlock nor read: an agent can read that token.
    const byToken = await call("/api/vault/secrets/unlock", { method: "POST", body: password });
    expect(byToken.status).toBe(403);
    expect((await json<{ code: string }>(byToken)).code).toBe("vault_locked");
    const unlocked = await call("/api/vault/secrets/unlock", { method: "POST", body: password, headers: device });
    const { secret } = await json<{ secret: string }>(unlocked);
    const path = `/api/files/encrypted?path=${encodeURIComponent(".env.local")}`;
    const opened = await call(path, { headers: { cookie, "x-eva-unlock": secret } });
    expect(opened.headers.get("cache-control")).toBe("no-store");
    expect(await json<{ text: string }>(opened)).toMatchObject({ text: "API_KEY=sk-example\n" });
    // The device cookie alone, or the token with the page's secret, opens nothing.
    expect((await call(path, { headers: { cookie } })).status).toBe(403);
    expect((await call(path, { headers: headers({ "x-eva-unlock": secret }) })).status).toBe(403);
    const status = await json<{ hasKey: boolean; unlocked: boolean }>(
      await call("/api/vault/secrets", { headers: { cookie, "x-eva-unlock": secret } }),
    );
    expect(status).toMatchObject({ hasKey: true, unlocked: true });
  });

  test("the Encrypt action gives a file its .eva-secret name, encrypts it and answers the new path (#1108)", async () => {
    attachApprover();
    const cookie = deviceCookieOf(await allowedCookie());
    const vaultPath = eva.status().vaultPath ?? "";
    writeFileSync(join(vaultPath, "plan.md"), "Plain plan\n");
    const encrypt = { method: "POST", body: { path: "plan.md" } } as const;
    // With no vault password, the file would stay plain under a secret name: nothing moves.
    const early = await call("/api/vault/secrets/encrypt-file", encrypt);
    expect(await json(early)).toMatchObject({ code: "vault_key_missing" });
    expect(existsSync(join(vaultPath, "plan.md"))).toBe(true);
    const device = { cookie, "content-type": "application/json" };
    await call("/api/vault/secrets/password", {
      method: "POST",
      body: { password: "correct horse battery" },
      headers: device,
    });
    // Encryption hides a file and shows nothing, so the local API token is enough, as for a rename.
    const done = await call("/api/vault/secrets/encrypt-file", encrypt);
    expect(await json(done)).toEqual({ path: "plan.md.eva-secret" });
    expect(existsSync(join(vaultPath, "plan.md"))).toBe(false);
    expect(readFileSync(join(vaultPath, "plan.md.eva-secret"), "utf8")).not.toContain("Plain plan");
    const folder = await call("/api/vault/secrets/encrypt-file", { method: "POST", body: { path: ".eva" } });
    expect(folder.status).toBe(409);
    expect((await call("/api/vault/secrets/encrypt-file", { method: "POST", body: {} })).status).toBe(400);
  });

  test("New secret file makes an encrypted file, answers its path, and makes none before the vault password (#1481)", async () => {
    attachApprover();
    const cookie = deviceCookieOf(await allowedCookie());
    const vaultPath = eva.status().vaultPath ?? "";
    const target = join(vaultPath, "Licence.txt.eva-secret");
    const make = { method: "POST", body: { folder: "", name: "Licence.txt" } } as const;
    expect(await json(await call("/api/vault/secrets/new-file", make))).toMatchObject({ code: "vault_key_missing" });
    expect(existsSync(target)).toBe(false);
    await call("/api/vault/secrets/password", {
      method: "POST",
      body: { password: "correct horse battery" },
      headers: { cookie, "content-type": "application/json" },
    });
    const done = await call("/api/vault/secrets/new-file", make);
    expect(done.status).toBe(201);
    expect(await json(done)).toEqual({ path: "Licence.txt.eva-secret" });
    expect(await json(await call("/api/files?path=Licence.txt.eva-secret"))).toMatchObject({ kind: "encrypted" });
    expect((await call("/api/vault/secrets/new-file", make)).status).toBe(409);
  });

  test("the Decrypt action needs a device that typed the vault password, never the local API token (#1109)", async () => {
    attachApprover();
    const cookie = deviceCookieOf(await allowedCookie());
    const vaultPath = eva.status().vaultPath ?? "";
    const device = { cookie, "content-type": "application/json" };
    await call("/api/vault/secrets/password", {
      method: "POST",
      body: { password: "correct horse battery" },
      headers: device,
    });
    writeFileSync(join(vaultPath, "memo.md"), "A memo\n");
    await call("/api/vault/secrets/encrypt-file", { method: "POST", body: { path: "memo.md" } });
    const body = { path: "memo.md.eva-secret" };
    const byToken = await call("/api/vault/secrets/decrypt-file", { method: "POST", body });
    expect(await json(byToken)).toMatchObject({ code: "vault_locked" });
    const unlocked = await call("/api/vault/secrets/unlock", {
      method: "POST",
      body: { password: "correct horse battery" },
      headers: device,
    });
    const { secret } = await json<{ secret: string }>(unlocked);
    const done = await call("/api/vault/secrets/decrypt-file", {
      method: "POST",
      body,
      headers: { ...device, "x-eva-unlock": secret },
    });
    expect(await json(done)).toEqual({ path: "memo.md" });
    expect(readFileSync(join(vaultPath, "memo.md"), "utf8")).toBe("A memo\n");
    expect(existsSync(join(vaultPath, "memo.md.eva-secret"))).toBe(false);
  });

  test("the Encrypt question asks whether the remote history holds a plain version (#1110)", async () => {
    const vaultPath = eva.status().vaultPath ?? "";
    writeFileSync(join(vaultPath, "fresh.md"), "Not pushed\n");
    const fresh = await call(`/api/vault/secrets/plain-history?path=${encodeURIComponent("fresh.md")}`);
    expect(fresh.headers.get("cache-control")).toBe("no-store");
    expect(await json(fresh)).toEqual({ plain: false });
    // A file that Encrypt refuses gets no answer either way.
    expect(await json(await call(`/api/vault/secrets/plain-history?path=${encodeURIComponent(".eva")}`))).toEqual({
      plain: null,
    });
  });

  test("a password change, by its own path or an older page's new-key path, locks the page (#775)", async () => {
    attachApprover();
    const cookie = deviceCookieOf(await allowedCookie());
    const device = { cookie, "content-type": "application/json" };
    const first = { password: "correct horse battery" };
    await call("/api/vault/secrets/password", { method: "POST", body: first, headers: device });
    let password = first;
    for (const [path, next] of [
      ["/api/vault/secrets/change-password", { password: "a second long password" }],
      ["/api/vault/secrets/new-key", { password: "a third long password" }],
    ] as const) {
      const unlocked = await call("/api/vault/secrets/unlock", { method: "POST", body: password, headers: device });
      const { secret } = await json<{ secret: string }>(unlocked);
      const changed = await call(path, { method: "POST", body: next, headers: { ...device, "x-eva-unlock": secret } });
      expect(changed.status).toBe(200);
      expect(await json<{ unlocked: boolean }>(changed)).toMatchObject({ unlocked: false });
      // The old password opens nothing any more.
      const old = await call("/api/vault/secrets/unlock", { method: "POST", body: password, headers: device });
      expect(old.status).not.toBe(200);
      password = next;
    }
  });
});
