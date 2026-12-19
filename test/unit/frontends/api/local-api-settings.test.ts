import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import { defaultConfig, homePaths, loadSecrets } from "../../../../src/core/settings/home.ts";
import { startLocalApi } from "../../../../src/frontends/api/local-api.ts";
import { systemProcessRunner, type ProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import { defaultChatNameRules } from "../../../../src/core/sessions/chat-namer.ts";
import { fakeGh } from "../../../support/fake-gh.ts";
import { gitEnvironment } from "../../../support/git-sandbox.ts";
import {
  api,
  call,
  engine,
  eva,
  headers,
  home,
  json,
  piLoginCalls,
  pushed,
  releaseReads,
  sandbox,
  setApi,
  setTurnScript,
  token,
  useLocalApiFixture,
} from "../../../support/local-api-fixture.ts";

useLocalApiFixture();
describe("web routes", () => {
  test("settings: read without secret values, write with a restart notice", async () => {
    const settings = await json<{ config: { timeZone: string }; secretsSet: Record<string, boolean> }>(
      await call("/api/settings"),
    );
    expect(settings.config.timeZone).toBe("UTC");
    expect(JSON.stringify(settings)).not.toContain(token);
    const saved = await call("/api/settings", { method: "PUT", body: { timeZone: "Europe/Madrid" } });
    expect(await json<{ saved: boolean; restartNeeded: boolean }>(saved)).toEqual({ saved: true, restartNeeded: true });
    expect((await call("/api/settings", { method: "PUT", body: { port: 5 } })).status).toBe(400);
    const setup = await json<{ engines: string[]; telegram: { paired: boolean } }>(await call("/api/settings/setup"));
    expect(setup).toMatchObject({ engines: ["claude-code"], telegram: { paired: false } });
  });

  test("trust: the overview, and the removal of a saved answer", async () => {
    expect(await json<unknown>(await call("/api/trust"))).toMatchObject({
      githubAccount: null,
      owners: [],
      answers: [],
    });
    const removed = await call("/api/trust/answers", { method: "DELETE", body: { url: "https://github.com/x/y" } });
    expect(await json<{ answers: unknown[] }>(removed)).toMatchObject({ answers: [] });
    expect((await call("/api/trust/answers", { method: "DELETE", body: {} })).status).toBe(400);
  });

  test("permissions: the fake engine describes no rules", async () => {
    expect(await json<unknown>(await call("/api/permissions"))).toEqual([]);
  });

  test("the Google login waits for a client, then gives Google's consent address", async () => {
    const early = await call("/api/google/login", { method: "POST", body: {} });
    expect(early.status).toBe(409);
    expect(await json<{ code: string }>(early)).toMatchObject({ code: "google_failed" });
    for (const [name, value] of [
      ["googleOauthClientId", "123456789012-clientid.apps.googleusercontent.com"],
      ["googleOauthClientSecret", "GOCSPX-client-secret-value"],
    ] as const)
      expect((await call(`/api/secrets/${name}`, { method: "PUT", body: { value } })).status).toBe(200);
    const started = await json<{ url: string }>(await call("/api/google/login", { method: "POST", body: {} }));
    expect(started.url).toStartWith("https://accounts.google.com/o/oauth2/v2/auth?");
    const finish = (body: unknown): Promise<Response> => call("/api/google/login/finish", { method: "POST", body });
    const wrong = await finish({ address: "http://127.0.0.1/eva-google-login?state=other&code=x" });
    expect(wrong.status).toBe(409);
    expect((await json<{ error: string }>(wrong)).error).toContain("older login");
    expect((await finish({})).status).toBe(400);
  });

  test("the Google log out answers, also with no login to end", async () => {
    const logOut = await call("/api/google/login", { method: "DELETE" });
    expect(logOut.status).toBe(200);
    expect(await json<{ restartNeeded: boolean }>(logOut)).toEqual({ restartNeeded: false });
  });

  test("the Claude login says what is missing, and checks the pasted code", async () => {
    const started = await call("/api/engines/claude-code/login", { method: "POST", body: {} });
    expect(started.status).toBe(409);
    expect(await json<{ code: string; error: string }>(started)).toMatchObject({ code: "claude_login_failed" });
    const finish = (body: unknown): Promise<Response> =>
      call("/api/engines/claude-code/login/finish", { method: "POST", body });
    expect((await finish({})).status).toBe(400);
    const early = await finish({ code: "example-code" });
    expect(early.status).toBe(409);
    expect((await json<{ error: string }>(early)).error).toContain("No Claude login waits");
  });

  test("the pi login lists providers, passes each answer to pi, and logs out", async () => {
    piLoginCalls.length = 0;
    expect(await json<{ id: string }[]>(await call("/api/engines/pi/providers"))).toMatchObject([{ id: "openrouter" }]);
    expect(await json<unknown>(await call("/api/engines/pi/models"))).toEqual([
      { id: "openrouter/z/model", name: "Z Model", provider: "openrouter" },
    ]);
    const started = await call("/api/engines/pi/login", {
      method: "POST",
      body: { provider: "openrouter", method: "api_key" },
    });
    expect(await json<{ question: { kind: string } }>(started)).toMatchObject({ question: { kind: "secret" } });
    // Built from parts, so the secret scan of the repository does not take it for a real key.
    const key = ["sk", "or", "v1", "0123456789abcdef".repeat(2)].join("-");
    const refused = await call("/api/engines/pi/login/answer", { method: "POST", body: { text: key } });
    const refusedText = await refused.text();
    expect(refusedText).toContain("Bad key");
    expect(refusedText).not.toContain(key);
    const answered = await call("/api/engines/pi/login/answer", { method: "POST", body: { text: "pasted-key" } });
    expect(await json<{ status: string }>(answered)).toMatchObject({ status: "done" });
    expect((await json<{ status: string }>(await call("/api/engines/pi/login"))).status).toBe("idle");
    expect((await call("/api/engines/pi/login", { method: "DELETE" })).status).toBe(200);
    expect((await call("/api/engines/pi/providers/openrouter", { method: "DELETE" })).status).toBe(200);
    const wrong = await call("/api/engines/pi/login", { method: "POST", body: { provider: "x", method: "password" } });
    expect(wrong.status).toBe(400);
    expect(piLoginCalls).toEqual([
      "start openrouter api_key pi-folder",
      `answer ${key}`,
      "answer pasted-key",
      "stop",
      "logout openrouter",
    ]);
  });

  test("the GitHub login gives the code, then saves the token", async () => {
    const finish = (): Promise<Response> => call("/api/github/login/finish", { method: "POST", body: {} });
    const early = await finish();
    expect(early.status).toBe(409);
    expect(await json<{ code: string; error: string }>(early)).toMatchObject({ code: "github_failed" });
    const started = await call("/api/github/login", { method: "POST", body: {} });
    expect(await json<{ code: string; url: string }>(started)).toEqual({
      code: "ABCD-1234",
      url: "https://github.com/login/device",
    });
    expect(await json<{ restartNeeded: boolean }>(await finish())).toEqual({ restartNeeded: true });
    expect(loadSecrets(homePaths(home)).githubToken).toBe("gho_example-page-login");
  });

  test("a device login changes the Google client and reaches the Google login", async () => {
    eva.deviceLogins.attachApprover({ name: "Telegram", canApprove: () => true, ask: () => undefined });
    const request = eva.deviceLogins.request("owner@example.com", "a phone");
    eva.deviceLogins.answer(request.id, "allow");
    const answer = eva.deviceLogins.check(request.id, "owner@example.com");
    const device = { cookie: `eva_device=${answer.state === "allowed" ? answer.token : ""}` };
    const deviceHeaders = { ...device, "content-type": "application/json" };
    const put = await call("/api/secrets/googleOauthClientId", {
      method: "PUT",
      body: { value: "123456789012-otherclient.apps.googleusercontent.com" },
      headers: deviceHeaders,
    });
    expect(put.status).toBe(200);
    // Past the login check: the finish route answers about the request itself.
    const finish = await call("/api/google/login/finish", { method: "POST", body: {}, headers: deviceHeaders });
    expect(finish.status).not.toBe(403);
  });

  test("secrets: write-only, only the ones that the page may change", async () => {
    const saved = await call("/api/secrets/githubToken", { method: "PUT", body: { value: "ghp_example-token-value" } });
    expect(await saved.text()).not.toContain("example-token-value");
    expect(saved.status).toBe(200);
    const settings = await json<{ secretsSet: Record<string, boolean> }>(await call("/api/settings"));
    expect(settings.secretsSet["githubToken"]).toBe(true);
    expect((await call("/api/secrets/githubToken", { method: "DELETE" })).status).toBe(200);
    expect(eva.publicSettings().secretsSet.githubToken).toBe(false);
    expect((await call("/api/secrets/localApiToken", { method: "PUT", body: { value: "x" } })).status).toBe(404);
    expect((await call("/api/secrets/githubToken", { method: "PUT", body: {} })).status).toBe(400);
    expect((await call("/api/secrets/githubToken", { method: "PUT", body: { value: " " } })).status).toBe(400);
  });

  test("an engine check may take longer than Bun's idle timeout", async () => {
    // A cold start of a real engine can outlast any idle timeout. A short one keeps the test fast.
    // Bun closes an idle request at its next 4 s tick, so 8 s leaves a margin on a slow runner.
    api.stop();
    setApi(
      startLocalApi({ eva, port: 0, token, extraHosts: [], allowedTailscaleIdentities: [], idleTimeoutSeconds: 1 }),
    );
    setTurnScript(async function* (request) {
      await Bun.sleep(8_000);
      yield* FakeEngine.answer(request, "OK");
    });
    // With no body, Bun counts the wait as idle: the case that closed the socket.
    const result = await json<{ ok: boolean }>(await call("/api/checks/claude-code", { method: "POST" }));
    expect(result.ok).toBe(true);
  }, 30_000);

  test("a check runs by name, and an unknown check is a 404", async () => {
    const result = await json<{ ok: boolean }>(await call("/api/checks/vault", { method: "POST", body: {} }));
    expect(result.ok).toBe(true);
    expect((await call("/api/checks/everything", { method: "POST", body: {} })).status).toBe(404);
    const engineCheck = await json<{ ok: boolean }>(
      await call("/api/checks/claude-code", { method: "POST", body: {} }),
    );
    expect(engineCheck.ok).toBe(true);
  });

  test("schedules: add, list, refuse an invalid one, and remove", async () => {
    const entry = { id: "morning", name: "Morning", at: "07:30", text: "Drink water." };
    expect((await call("/api/schedules", { method: "POST", body: entry })).status).toBe(201);
    const listed = await json<{
      schedules: { schedule: { id: string }; nextRun: string; lastRun: unknown }[];
      timeZone: string;
    }>(await call("/api/schedules"));
    expect(listed.schedules.map((view) => [view.schedule.id, view.nextRun, view.lastRun])).toEqual([
      ["morning", "2026-10-15T07:30", null],
    ]);
    expect(listed.timeZone).toBe("UTC");
    const invalid = await call("/api/schedules", { method: "POST", body: { id: "x" } });
    expect(invalid.status).toBe(400);
    expect((await call("/api/schedules/morning", { method: "DELETE" })).status).toBe(204);
    expect((await call("/api/schedules/morning", { method: "DELETE" })).status).toBe(404);
    expect((await call("/api/schedules/morning", { method: "PUT", body: {} })).status).toBe(404);
  });

  test("schedules: turn one off and on, and refuse a bad body or an unknown id (#188)", async () => {
    const entry = { id: "morning", name: "Morning", at: "07:30", text: "Drink water." };
    await call("/api/schedules", { method: "POST", body: entry });
    const off = await call("/api/schedules/morning", { method: "PATCH", body: { enabled: false } });
    expect(off.status).toBe(204);
    const listed = await json<{ schedules: { schedule: { enabled: boolean }; nextRun: string | null }[] }>(
      await call("/api/schedules"),
    );
    expect(listed.schedules.map((view) => [view.schedule.enabled, view.nextRun])).toEqual([[false, null]]);
    expect((await call("/api/schedules/morning", { method: "PATCH", body: { enabled: true } })).status).toBe(204);
    expect((await call("/api/schedules/morning", { method: "PATCH", body: { enabled: "no" } })).status).toBe(400);
    expect((await call("/api/schedules/nobody", { method: "PATCH", body: { enabled: true } })).status).toBe(404);
  });

  test("schedules: edit the form's fields of one, keep its other keys, and refuse a bad edit (#467)", async () => {
    const entry = { id: "morning", name: "Morning", at: "07:30", text: "Drink water.", model: "sonnet" };
    await call("/api/schedules", { method: "POST", body: entry });
    const fields = { name: "Early", at: "06:00", text: "Drink water." };
    const edited = await call("/api/schedules/morning", { method: "PATCH", body: { fields } });
    expect(edited.status).toBe(200);
    expect(await json(edited)).toMatchObject({ id: "morning", name: "Early", at: "06:00", model: "sonnet" });
    const bad = await call("/api/schedules/morning", { method: "PATCH", body: { fields: { name: "Early" } } });
    expect(bad.status).toBe(400);
    const nobody = await call("/api/schedules/nobody", { method: "PATCH", body: { fields } });
    expect(nobody.status).toBe(404);
    // One change per call, so a body with both never drops the edit and answers 204.
    const both = await call("/api/schedules/morning", { method: "PATCH", body: { enabled: false, fields } });
    expect(both.status).toBe(400);
  });

  test("chat names: the rules read back as saved, with the default rules and the state that the setting chooses, and a long or bad body is refused (issue 50, #1288)", async () => {
    expect(await json(await call("/api/chat-names"))).toEqual({
      rules: "",
      defaultRules: defaultChatNameRules,
      enabled: false,
    });
    const saved = await call("/api/chat-names", { method: "PUT", body: { rules: "Lead with an emoji." } });
    expect(await json(saved)).toMatchObject({ rules: "Lead with an emoji." });
    expect(await json(await call("/api/chat-names"))).toMatchObject({ rules: "Lead with an emoji.", enabled: false });
    expect((await call("/api/chat-names", { method: "PUT", body: { rules: "x".repeat(5_000) } })).status).toBe(400);
    expect((await call("/api/chat-names", { method: "PUT", body: {} })).status).toBe(400);
    expect((await call("/api/chat-names", { method: "DELETE" })).status).toBe(404);
  });

  test("composer menu: items save, rename, run and go, and a bad body is refused (issue 661)", async () => {
    const empty = await json<{ textActions: unknown[] }>(await call("/api/composer-menu"));
    expect(Array.isArray(empty.textActions)).toBe(true);
    const action = { name: "Shout", model: "sonnet", prompt: "Write it in capitals." };
    expect((await call("/api/composer-menu/text-actions", { method: "PUT", body: action })).status).toBe(200);
    const prompt = { name: "Plan", text: "Write a plan first." };
    const saved = await json<{ textActions: unknown[]; savedPrompts: unknown[] }>(
      await call("/api/composer-menu/saved-prompts", { method: "PUT", body: prompt }),
    );
    expect(saved.textActions).toContainEqual(action);
    expect(saved.savedPrompts).toContainEqual(prompt);

    setTurnScript((request) => FakeEngine.answer(request, "HELLO"));
    const run = await call("/api/composer-menu/text-actions/run", {
      method: "POST",
      body: { name: "Shout", engine: "claude-code", text: "hello" },
    });
    expect(await json(run)).toEqual({ text: "HELLO" });
    expect(engine.requests.at(-1)?.model).toBe("sonnet");

    const renamed = await json<{ savedPrompts: unknown[] }>(
      await call("/api/composer-menu/saved-prompts", {
        method: "PUT",
        body: { name: "Plan first", previousName: "Plan", text: "Write a plan first." },
      }),
    );
    expect(renamed.savedPrompts).toContainEqual({ name: "Plan first", text: "Write a plan first." });
    expect(renamed.savedPrompts).not.toContainEqual(prompt);
    const removed = await json<{ textActions: unknown[] }>(
      await call("/api/composer-menu/text-actions", { method: "DELETE", body: { name: "Shout" } }),
    );
    expect(removed.textActions).not.toContainEqual(action);

    const badName = await call("/api/composer-menu/saved-prompts", { method: "PUT", body: { name: "a/b", text: "x" } });
    expect(badName.status).toBe(400);
    expect(await json(badName)).toMatchObject({ code: "menu_item_invalid" });
    const badModel = await call("/api/composer-menu/text-actions", {
      method: "PUT",
      body: { name: "X", model: "huge", prompt: "x" },
    });
    expect(badModel.status).toBe(400);
    const missing = await call("/api/composer-menu/text-actions/run", {
      method: "POST",
      body: { name: "Gone", engine: "claude-code", text: "hello" },
    });
    expect(missing.status).toBe(404);
    await call("/api/composer-menu/text-actions", { method: "PUT", body: action });
    const emptyBox = await call("/api/composer-menu/text-actions/run", {
      method: "POST",
      body: { name: "Shout", engine: "claude-code", text: " " },
    });
    expect(emptyBox.status).toBe(400);
    expect(await json(emptyBox)).toMatchObject({ code: "menu_item_invalid" });
  });

  test("push: a device subscribes, gets each alert as a push, reads the newest alert, and leaves", async () => {
    const key = await json<{ publicKey: string; isHub: boolean; devices: unknown[] }>(await call("/api/push"));
    expect(key.isHub).toBe(true);
    expect(Buffer.from(key.publicKey, "base64url")).toHaveLength(65);
    expect(key.devices).toEqual([]);
    const endpoint = "https://fcm.googleapis.com/fcm/send/device-1";
    const added = await json<{ devices: { endpoint: string; label: string }[] }>(
      await call("/api/push/devices", {
        method: "POST",
        body: { subscription: { endpoint, keys: { p256dh: "key", auth: "secret" } }, label: "Phone" },
      }),
    );
    expect(added.devices.map((device) => [device.endpoint, device.label])).toEqual([[endpoint, "Phone"]]);

    expect((await call("/api/push/test", { method: "POST" })).status).toBe(204);
    expect(pushed).toEqual([endpoint]);
    // A real alert goes to the device too, with a number that the device uses to show it once.
    eva.reportProblem("example_problem", { level: "warn", message: "Something broke.", resolvedMessage: "Fixed." });
    await Bun.sleep(10);
    expect(pushed).toEqual([endpoint, endpoint]);
    const recent = await json<{ alerts: { key: string; seq: number }[] }>(await call("/api/notifications/recent"));
    expect(recent.alerts.map((alert) => [alert.key, alert.seq])).toEqual([
      ["example_problem", 2],
      ["push_test", 1],
    ]);

    const bad = await call("/api/push/devices", {
      method: "POST",
      body: { subscription: { endpoint: "https://example.com/x", keys: { p256dh: "k", auth: "a" } }, label: "X" },
    });
    expect(bad.status).toBe(400);
    const removed = await json<{ devices: unknown[] }>(
      await call("/api/push/devices", { method: "DELETE", body: { endpoint } }),
    );
    expect(removed.devices).toEqual([]);
    expect((await call("/api/push/other")).status).toBe(404);
  });

  test("push: a device picks its kinds, says that its page is in view, and reads only its own alerts", async () => {
    const endpoint = "https://fcm.googleapis.com/fcm/send/device-2";
    const subscription = { endpoint, keys: { p256dh: "key", auth: "secret" } };
    await call("/api/push/devices", { method: "POST", body: { subscription, label: "Phone" } });
    const picked = await json<{ devices: { kinds: string[] }[] }>(
      await call("/api/push/devices", { method: "PATCH", body: { endpoint, kinds: ["replies", "alerts"] } }),
    );
    expect(picked.devices.map((device) => device.kinds)).toEqual([["replies", "alerts"]]);
    const unknown = await call("/api/push/devices", {
      method: "PATCH",
      body: { endpoint: "https://fcm.googleapis.com/fcm/send/none", kinds: [] },
    });
    expect(unknown.status).toBe(404);
    expect((await call("/api/push/devices", { method: "PATCH", body: { endpoint, kinds: ["nope"] } })).status).toBe(
      400,
    );

    const other = "https://fcm.googleapis.com/fcm/send/device-3";
    await call("/api/push/devices", {
      method: "POST",
      body: { subscription: { ...subscription, endpoint: other }, label: "PC" },
    });

    const claim = (inView: boolean): Promise<Response> =>
      call("/api/push/in-view", { method: "POST", body: { endpoint, pageId: "tab-1", inView } });
    expect((await claim(true)).status).toBe(204);
    eva.reportProblem("while_in_view", { level: "warn", message: "Broke.", resolvedMessage: "Fixed." });
    await claim(false);
    eva.reportProblem("out_of_view", { level: "warn", message: "Broke.", resolvedMessage: "Fixed." });
    await Bun.sleep(10);
    expect(pushed).toEqual([other, endpoint, other]);
    const own = await json<{ alerts: { key: string }[] }>(
      await call("/api/notifications/recent", { method: "POST", body: { endpoint } }),
    );
    expect(own.alerts.map((alert) => alert.key)).toEqual(["out_of_view"]);
    const others = await json<{ alerts: { key: string }[] }>(
      await call("/api/notifications/recent", { method: "POST", body: { endpoint: other } }),
    );
    expect(others.alerts.map((alert) => alert.key)).toEqual(["out_of_view", "while_in_view"]);

    const unknownClaim = await call("/api/push/in-view", {
      method: "POST",
      body: { endpoint: "https://fcm.googleapis.com/fcm/send/none", pageId: "tab-1", inView: true },
    });
    expect(unknownClaim.status).toBe(404);
    // A claim names the chats that the page shows (#614).
    const chatsClaim = (chats: unknown): Promise<Response> =>
      call("/api/push/in-view", { method: "POST", body: { endpoint, pageId: "tab-1", inView: true, chats } });
    expect((await chatsClaim(["chat-a"])).status).toBe(204);
    expect((await chatsClaim([42])).status).toBe(400);
    expect((await chatsClaim(null)).status).toBe(400);
    // A page of a device with no notifications claims too, and a claim says whether the person is active (#1136).
    const otherClaim = (body: object): Promise<Response> =>
      call("/api/push/in-view", {
        method: "POST",
        body: { pageId: "tab-9", inView: true, chats: ["chat-a"], ...body },
      });
    expect((await otherClaim({ active: true })).status).toBe(204);
    expect((await otherClaim({ endpoint: null, active: false })).status).toBe(204);
    expect((await otherClaim({ active: "yes" })).status).toBe(400);
    expect((await call("/api/notifications/recent", { method: "POST", body: {} })).status).toBe(400);
  });

  test("push: a device login's subscription ends with that device login, and a token login's stays", async () => {
    eva.deviceLogins.attachApprover({ name: "Telegram", canApprove: () => true, ask: () => undefined });
    const request = eva.deviceLogins.request("owner@example.com", "a phone");
    eva.deviceLogins.answer(request.id, "allow");
    const answer = eva.deviceLogins.check(request.id, "owner@example.com");
    const deviceToken = answer.state === "allowed" ? answer.token : "";
    const keys = { p256dh: "key", auth: "secret" };
    const phone = "https://fcm.googleapis.com/fcm/send/phone";
    const computer = "https://fcm.googleapis.com/fcm/send/computer";
    await call("/api/push/devices", {
      method: "POST",
      body: { subscription: { endpoint: phone, keys }, label: "Phone" },
      headers: { cookie: `eva_device=${deviceToken}`, "content-type": "application/json" },
    });
    // The token wins over a cookie that the same browser also carries.
    await call("/api/push/devices", {
      method: "POST",
      body: { subscription: { endpoint: computer, keys }, label: "Computer" },
      headers: headers({ cookie: `eva_device=${deviceToken}` }),
    });
    const [phoneDevice] = await json<{ id: string }[]>(await call("/api/devices"));
    expect((await call(`/api/devices/${phoneDevice?.id ?? ""}`, { method: "DELETE" })).status).toBeLessThan(300);
    const left = await json<{ devices: { endpoint: string }[] }>(await call("/api/push"));
    expect(left.devices.map((device) => device.endpoint)).toEqual([computer]);
  });
});

describe("updates and the vault sync", () => {
  test("without an update channel, the status is null and an update is refused", async () => {
    expect(await json<unknown>(await call("/api/update"))).toBeNull();
    expect((await call("/api/update", { method: "POST", body: {} })).status).toBe(409);
    expect((await call("/api/update/check", { method: "POST", body: {} })).status).toBe(409);
  });

  test("without a claude program, the engine update status is null and an update is refused", async () => {
    expect(await json<unknown>(await call("/api/update/engine"))).toBeNull();
    const refused = await call("/api/update/engine", { method: "POST", body: {} });
    expect(refused.status).toBe(409);
    expect(await json<unknown>(refused)).toEqual({ error: "No claude program was found." });
  });

  test("the versions hold Eva's own and one entry for each tool", async () => {
    const versions = await json<{ eva: string; tools: { program: string }[] }>(await call("/api/versions"));
    expect(versions.eva).toMatch(/^\d+\.\d+\.\d+/);
    expect(versions.tools.map((tool) => tool.program)).toContain("claude");
  });

  test("the latest versions name each tool that Eva installs, and null when no source answers", async () => {
    expect(await json<unknown>(await call("/api/versions/latest"))).toEqual([
      { program: "claude", latest: null },
      { program: "pi", latest: null },
      { program: "uv", latest: null },
      { program: "gh", latest: null },
    ]);
  });

  test("the changelog reads GitHub once, and the next page open in the hour reads it again from memory", async () => {
    const before = releaseReads;
    await call("/api/update/changelog");
    expect((await call("/api/update/changelog")).status).toBe(200);
    expect(releaseReads - before).toBe(1);
  });

  test("the changelog lists the published releases with their changes", async () => {
    expect(await json<unknown>(await call("/api/update/changelog"))).toEqual([
      {
        version: "9.1.0",
        publishedAt: null,
        sections: [{ title: "New features", changes: [{ text: "Voice notes", pullRequest: 7 }] }],
        installed: false,
      },
    ]);
  });

  test("a tool install answers with what happened, and refuses a tool that Eva does not install", async () => {
    const result = await json<{ ok: boolean; message: string }>(
      await call("/api/tools/install", { method: "POST", body: { program: "gh" } }),
    );
    expect(result.ok).toBe(false);
    expect(result.message).toContain("Eva could not install gh");
    expect((await call("/api/tools/install", { method: "POST", body: { program: "git" } })).status).toBe(400);
  });

  test("the voice notes install answers with what happened", async () => {
    const result = await json<{ ok: boolean; message: string }>(
      await call("/api/voice-notes/install", { method: "POST", body: {} }),
    );
    expect(result.ok).toBe(false);
    expect(result.message).toContain("Eva could not install");
    const versions = await json<{ voiceNotes: { missing: string[] } }>(await call("/api/versions"));
    expect(versions.voiceNotes.missing).toContain("speech model");
  });

  test("the voice models list, choose and delete, and a failed download names its problem (#1236)", async () => {
    interface Models {
      models: { id: string; onDisk: boolean; inUse: boolean }[];
      download: unknown;
      problem: string | null;
    }
    const before = await json<Models>(await call("/api/voice-models"));
    expect(before.models.map((model) => model.id)).toEqual(["base", "small", "large-v3-turbo"]);
    const chosen = await json<{ ok: boolean; message: string; started?: boolean }>(
      await call("/api/voice-models/small", { method: "POST", body: {} }),
    );
    expect(chosen).toEqual({ ok: true, message: "Eva downloads the small model (190 MB).", started: true });
    let after = await json<Models>(await call("/api/voice-models"));
    // On Windows, a refused connection takes about 2 seconds.
    for (let attempt = 0; attempt < 200 && after.download !== null; attempt += 1) {
      await Bun.sleep(50);
      after = await json<Models>(await call("/api/voice-models"));
    }
    expect(after.problem).toContain("The download failed");
    const removed = await json<{ ok: boolean }>(await call("/api/voice-models/small", { method: "DELETE" }));
    expect(removed.ok).toBe(true);
    const unknown = await json<{ ok: boolean }>(await call("/api/voice-models/huge", { method: "DELETE" }));
    expect(unknown.ok).toBe(false);
  });

  test("Make this machine the hub answers with the new status", async () => {
    const response = await call("/api/hub", { method: "POST", body: {} });
    expect(await json<{ role: string }>(response)).toMatchObject({ role: "hub" });
  });

  test("lists the computers with the vault, with this one as the hub", async () => {
    const computers = await json<{ name: string; role: string; current: boolean }[]>(await call("/api/computers"));
    expect(computers).toHaveLength(1);
    expect(computers[0]).toMatchObject({ role: "hub", current: true });
  });

  test("hides the notice of an open problem, and answers 404 for a problem that is not open (#541)", async () => {
    eva.reportProblem("example_problem", { level: "warn", message: "Something broke.", resolvedMessage: "Fixed." });
    const hidden = await call("/api/problems/hide", { method: "POST", body: { key: "example_problem" } });
    expect(hidden.status).toBe(200);
    expect(await json<{ problemDetails: unknown[] }>(hidden)).toMatchObject({
      problemDetails: [{ key: "example_problem", hidden: true }],
    });
    const gone = await call("/api/problems/hide", { method: "POST", body: { key: "no_such_problem" } });
    expect(gone.status).toBe(404);
    expect((await call("/api/problems/hide", { method: "POST", body: {} })).status).toBe(400);
  });

  test("answers the question about an edited calendar event, and refuses a wrong answer (#1414)", async () => {
    const answered = await call("/api/things/calendar-answer", {
      method: "POST",
      body: { thingId: "dentist", answer: "restore" },
    });
    expect(answered.status).toBe(200);
    const wrong = await call("/api/things/calendar-answer", {
      method: "POST",
      body: { thingId: "x", answer: "maybe" },
    });
    expect(wrong.status).toBe(400);
  });

  test("snoozes an open problem until a time, and brings it back (#1315)", async () => {
    eva.reportProblem("example_problem", { level: "warn", message: "Something broke.", resolvedMessage: "Fixed." });
    // Eva runs on a fake clock: the problem started now.
    const since = eva.status().problemDetails[0]?.since ?? "";
    const until = new Date(Date.parse(since) + 60 * 60_000).toISOString();
    const snoozed = await call("/api/problems/hide", { method: "POST", body: { key: "example_problem", until } });
    expect(snoozed.status).toBe(200);
    expect(await json<{ problemDetails: unknown[] }>(snoozed)).toMatchObject({
      problemDetails: [{ key: "example_problem", hidden: true, snoozedUntil: until }],
    });
    const past = await call("/api/problems/hide", {
      method: "POST",
      body: { key: "example_problem", until: "2020-01-01T00:00:00.000Z" },
    });
    expect(past.status).toBe(400);
    expect(await json<{ error: string }>(past)).toEqual({
      error: "This time has passed. Check the clock of this device.",
    });
    const shown = await call("/api/problems/show", { method: "POST", body: { key: "example_problem" } });
    expect(await json<{ problemDetails: unknown[] }>(shown)).toMatchObject({
      problemDetails: [{ key: "example_problem", hidden: false }],
    });
    expect((await call("/api/problems/show", { method: "POST", body: { key: "no_such_problem" } })).status).toBe(404);
  });

  test("lists the notification history, and marks entries as read (#566)", async () => {
    eva.reportProblem("example_problem", { level: "warn", message: "Something broke.", resolvedMessage: "Fixed." });
    const listed = await json<{ entries: { seq: number; key: string; read: boolean }[] }>(
      await call("/api/notifications"),
    );
    const entry = listed.entries.find((candidate) => candidate.key === "example_problem");
    expect(entry?.read).toBe(false);
    const read = await json<{ entries: { seq: number; read: boolean }[] }>(
      await call("/api/notifications/read", { method: "POST", body: { seqs: [entry?.seq] } }),
    );
    expect(read.entries.find((candidate) => candidate.seq === entry?.seq)?.read).toBe(true);
    const all = await json<{ entries: { read: boolean }[] }>(
      await call("/api/notifications/read", { method: "POST", body: { all: true } }),
    );
    expect(all.entries.every((candidate) => candidate.read)).toBe(true);
    expect((await call("/api/notifications/read", { method: "POST", body: {} })).status).toBe(400);
  });

  test("Sync now answers with the sync state", async () => {
    const response = await call("/api/vault/sync", { method: "POST", body: {} });
    expect(response.status).toBe(200);
    expect(await json<{ status: string }>(response)).toMatchObject({ status: "ok" });
  });

  test("the vault conflicts list, and a pick for a note with no conflict changes nothing", async () => {
    const listed = await json<{ conflicts: unknown[] }>(await call("/api/vault/conflicts"));
    expect(listed.conflicts).toEqual([]);
    const picked = await call("/api/vault/conflicts", { method: "POST", body: { path: "a.md", choice: "mine" } });
    expect(picked.status).toBe(200);
    expect(await json<{ found: boolean }>(picked)).toMatchObject({ found: false });
    const invalid = await call("/api/vault/conflicts", { method: "POST", body: { path: "a.md", choice: "all" } });
    expect(invalid.status).toBe(400);
  });
});

describe("the vault step", () => {
  test("with no GitHub token, the list of repositories says what to do", async () => {
    const response = await call("/api/vault/repositories");
    expect(response.status).toBe(409);
    expect(await json<{ code: string }>(response)).toMatchObject({ code: "github_failed" });
  });

  test("a vault in place refuses a clone and a new vault, and a bad request is refused", async () => {
    const clone = await call("/api/vault/clone", { method: "POST", body: { repository: sandbox.remote } });
    expect(clone.status).toBe(409);
    expect(await json<{ code: string }>(clone)).toMatchObject({ code: "vault_not_found" });
    const create = await call("/api/vault/create", {
      method: "POST",
      body: { name: "Sam", language: "English", topics: ["work"], repository: "vault" },
    });
    expect(await json<{ code: string }>(create)).toMatchObject({ code: "vault_not_found" });
    expect((await call("/api/vault/clone", { method: "POST", body: {} })).status).toBe(400);
    expect((await call("/api/vault/create", { method: "POST", body: { name: "Sam" } })).status).toBe(400);
    // The cloned vault has a remote, so it needs no push.
    expect((await call("/api/vault/push", { method: "POST", body: { repository: "vault" } })).status).toBe(400);
  });
});

describe("voice notes", () => {
  test("a machine without a whisper model says so, and its status has no voice notes", async () => {
    expect((await json<{ voiceNotes: boolean }>(await call("/api/status"))).voiceNotes).toBe(false);
    const response = await fetch(`${api.url}/api/transcribe`, { method: "POST", headers: headers(), body: "audio" });
    expect(response.status).toBe(409);
    expect((await json<{ code: string }>(response)).code).toBe("voice_unavailable");
  });

  /** An Eva with voice notes on, whose programs answer through `run`. */
  function listeningEva(run: ProcessRunner["run"]): {
    url: string;
    stop: () => void;
  } {
    // Voice notes are on only when the model and both programs are files that exist.
    const [modelPath, ffmpegExecutable, whisperExecutable] = ["model.bin", "ffmpeg", "whisper-cli"].map((name) => {
      const path = join(home, "voice-files", name);
      mkdirSync(join(home, "voice-files"), { recursive: true });
      writeFileSync(path, "pretend");
      return path;
    });
    const voice = {
      ...defaultConfig.voice,
      modelPath: modelPath ?? "",
      ffmpegExecutable: ffmpegExecutable ?? "",
      whisperExecutable: whisperExecutable ?? "",
    };
    const listening = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: null, voice },
      secrets: {},
      engines: [new FakeEngine()],
      runner: { run },
      processEnvironment: gitEnvironment,
      now: () => new Date("2026-10-14T10:30:00Z"),
      basePrompt: "Base.",
    });
    const listeningApi = startLocalApi({
      eva: listening,
      port: 0,
      token,
      extraHosts: [],
      allowedTailscaleIdentities: [],
    });
    return {
      url: listeningApi.url,
      stop: () => {
        listeningApi.stop();
        listening.stop();
      },
    };
  }

  test("the page's recording becomes text on this machine", async () => {
    const decoded: string[] = [];
    const listening = listeningEva((command) => {
      if (command[0]?.endsWith("ffmpeg") === true) decoded.push(command[command.indexOf("-i") + 1] ?? "");
      const stdout = command[0]?.endsWith("whisper-cli") === true ? " [BLANK_AUDIO] Hello Eva \n" : "";
      return Promise.resolve({ exitCode: 0, stdout, stderr: "" });
    });
    try {
      expect(
        (await json<{ voiceNotes: boolean }>(await fetch(`${listening.url}/api/status`, { headers: headers() })))
          .voiceNotes,
      ).toBe(true);
      const response = await fetch(`${listening.url}/api/transcribe`, {
        method: "POST",
        headers: headers({ "content-type": "audio/webm" }),
        body: new Uint8Array([1, 2, 3]),
      });
      expect(await json<unknown>(response)).toEqual({ text: "Hello Eva" });
      expect(decoded).toHaveLength(1);
      const tooLong = await fetch(`${listening.url}/api/transcribe`, {
        method: "POST",
        headers: headers({ "content-type": "audio/webm" }),
        body: new Uint8Array(26 * 1024 * 1024),
      });
      expect(tooLong.status).toBe(413);
    } finally {
      listening.stop();
    }
  });

  test("the page reads the progress of its note while whisper runs (#1303)", async () => {
    let release = (): void => undefined;
    const whisperWaits = new Promise<void>((resolve) => {
      release = resolve;
    });
    const listening = listeningEva(async (command, options) => {
      if (command[0]?.endsWith("whisper-cli") !== true) return { exitCode: 0, stdout: "", stderr: "" };
      options.onErrorLine?.("whisper_print_progress_callback: progress =  40%");
      await whisperWaits;
      return { exitCode: 0, stdout: "Hello", stderr: "" };
    });
    const progress = async (note: string): Promise<unknown> =>
      json<unknown>(await fetch(`${listening.url}/api/transcribe/progress?note=${note}`, { headers: headers() }));
    try {
      const text = fetch(`${listening.url}/api/transcribe?note=n1`, {
        method: "POST",
        headers: headers({ "content-type": "audio/webm" }),
        body: new Uint8Array([1, 2, 3]),
      });
      let wait: unknown = null;
      for (let tries = 0; tries < 100 && !JSON.stringify(wait).includes("0.4"); tries += 1) {
        wait = await progress("n1");
        await Bun.sleep(10);
      }
      // The test clock stands still, so the time left is 0.
      expect(wait).toEqual({ wait: { share: 0.4, leftMs: 0 } });
      expect(await progress("another-note")).toEqual({ wait: null });
      release();
      expect(await json<unknown>(await text)).toEqual({ text: "Hello" });
      expect(await progress("n1")).toEqual({ wait: null });
    } finally {
      release();
      listening.stop();
    }
  });
});

describe("problems, logs and restart", () => {
  test("the status carries the open problems", async () => {
    eva.reportProblem("vault_sync", { level: "error", message: "The vault sync failed.", resolvedMessage: "Fixed." });
    expect(await json<{ problems: string[] }>(await call("/api/status"))).toMatchObject({
      problems: ["The vault sync failed."],
    });
  });

  test("GET /api/logs gives the last warnings and errors, and the error level only errors", async () => {
    const folder = homePaths(home).logsFolder;
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, "eva-2026-10-14.jsonl"),
      [
        { at: "2026-10-14T09:00:00.000Z", level: "warn", message: "A warning.", details: { reason: "slow" } },
        { at: "2026-10-14T10:00:00.000Z", level: "error", message: "An error." },
      ]
        .map((record) => JSON.stringify(record))
        .join("\n") + "\n",
    );
    expect(await json<unknown>(await call("/api/logs?limit=5"))).toEqual([
      { at: "2026-10-14T09:00:00.000Z", level: "warn", message: "A warning.", summary: "reason: slow" },
      { at: "2026-10-14T10:00:00.000Z", level: "error", message: "An error.", summary: "" },
    ]);
    expect(await json<{ message: string }[]>(await call("/api/logs?level=error"))).toMatchObject([
      { message: "An error." },
    ]);
    expect((await call("/api/logs?level=info")).status).toBe(400);
    expect((await call("/api/logs?limit=many")).status).toBe(400);
  });

  test("POST /api/restart answers first, then restarts Eva through the update path", async () => {
    const restarts: string[] = [];
    const restarting = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: null },
      secrets: {},
      engines: [new FakeEngine()],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date("2026-10-14T10:30:00Z"),
      basePrompt: "Base.",
      restartForUpdate: () => restarts.push("restart"),
    });
    const restartingApi = startLocalApi({
      eva: restarting,
      port: 0,
      token,
      extraHosts: [],
      allowedTailscaleIdentities: [],
    });
    try {
      const response = await fetch(`${restartingApi.url}/api/restart`, {
        method: "POST",
        headers: headers(),
        body: "{}",
      });
      expect(response.status).toBe(202);
      expect(restarts).toEqual([]);
      for (let round = 0; round < 200 && restarts.length === 0; round += 1) await Bun.sleep(10);
      expect(restarts).toEqual(["restart"]);
    } finally {
      restartingApi.stop();
      restarting.stop();
    }
  });
});

describe("compression", () => {
  test("a large JSON answer is gzipped for a client that accepts gzip (#1049)", async () => {
    for (let index = 0; index < 6; index++) {
      await call("/api/sessions", { method: "POST", body: { mode: "assistant", model: "default" } });
    }
    const raw = await fetch(`${api.url}/api/sessions`, {
      headers: { ...headers(), "accept-encoding": "gzip" },
      decompress: false,
    });
    expect(raw.headers.get("content-encoding")).toBe("gzip");
    const listed = JSON.parse(
      new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(await raw.arrayBuffer()))),
    ) as unknown;
    expect(Array.isArray(listed)).toBe(true);
    const plain = await call("/api/sessions", { headers: { ...headers(), "accept-encoding": "identity" } });
    expect(plain.headers.get("content-encoding")).toBeNull();
    expect(await plain.json()).toEqual(listed);
  });
});
