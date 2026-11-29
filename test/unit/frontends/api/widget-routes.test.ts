/**
 * The widget routes of the local API (#691): the settings list, the grid's tokens, and the files
 * of a sandboxed widget, which come with `Origin: null` and no cookie.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import { googleCredentialsFolder } from "../../../../src/core/google/google-login.ts";
import { googleScopes } from "../../../../src/core/google/google-scopes.ts";
import { defaultConfig, homePaths, saveConfig } from "../../../../src/core/settings/home.ts";
import { vaultSettingsPath } from "../../../../src/core/settings/settings.ts";
import { startLocalApi, type LocalApi } from "../../../../src/frontends/api/local-api.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import { fakeGoogle } from "../../../support/fake-google.ts";
import { createGitSandbox, gitEnvironment, gitHookTimeoutMs, type GitSandbox } from "../../../support/git-sandbox.ts";

const token = "widget-routes-token-for-tests";
const id = "example-owner/habits";
const manifest = {
  contract: 1,
  name: "Habits",
  size: "medium",
  inputs: [
    {
      id: "habits",
      type: "folder",
      label: "Habits folder",
      description: "One file for each habit.",
      why: "The widget shows and checks your habits.",
      required: true,
      access: "write",
      schema: "schemas/habits.json",
      files: "*.json",
    },
  ],
  hosts: [{ url: "https://api.example.com", why: "The widget reads the weather." }],
};

let sandbox: GitSandbox;
let home: string;
let vault: string;
let eva: Eva;
let api: LocalApi;

/**
 * An Eva of the test home. The base widgets would share the one local remote, so she has none,
 * unless `withBaseWidgets` keeps the ones that ship with Eva.
 */
function evaWith(vaultPath: string, withBaseWidgets = false, at = home): Eva {
  return new Eva({
    paths: homePaths(at),
    config: { ...defaultConfig, vaultPath, timeZone: "UTC", sync: { ...defaultConfig.sync, enabled: false } },
    secrets: {},
    engines: [new FakeEngine((request) => FakeEngine.answer(request, "answer"))],
    runner: systemProcessRunner,
    processEnvironment: gitEnvironment,
    now: () => new Date("2026-10-14T10:30:00Z"),
    basePrompt: "Base.",
    widgetRemote: () => sandbox.remote,
    ...(withBaseWidgets ? {} : { baseWidgets: [] }),
    // The notes of an update come from GitHub: a test reaches no network.
    githubRequest: () => Promise.resolve({ status: 404, body: "" }),
  });
}

function call(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<Response> {
  return fetch(`${api.url}${path}`, {
    method: init.method ?? "GET",
    headers: init.headers ?? { authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(init.body === undefined ? {} : { body: typeof init.body === "string" ? init.body : JSON.stringify(init.body) }),
  });
}

/** A request as a sandboxed frame sends it: no cookie, no login, and `Origin: null`. */
function frameCall(path: string, method = "GET", body?: string, extra: Record<string, string> = {}): Promise<Response> {
  return fetch(`${api.url}${path}`, {
    method,
    headers: { origin: "null", "sec-fetch-dest": "empty", ...extra },
    ...(body === undefined ? {} : { body }),
  });
}

async function approvedSrc(): Promise<string> {
  expect((await call("/api/widgets", { method: "POST", body: { repository: "Example-Owner/Habits" } })).status).toBe(
    201,
  );
  const review = (await (await call(`/api/widgets/${id}/review`)).json()) as { commit: string };
  const approved = await call(`/api/widgets/${id}/approve`, {
    method: "POST",
    body: { commit: review.commit, values: { habits: "Life/Habits" } },
  });
  if (approved.status !== 200) throw new Error(await approved.text());
  const frames = (await (
    await call("/api/widgets/frames", { method: "POST", body: { scheme: "dark", colors: { "--bg": "#000000" } } })
  ).json()) as { src: string; token: string }[];
  const src = frames[0]?.src;
  if (src === undefined) throw new Error("The widget must have a frame.");
  return src;
}

beforeEach(() => {
  sandbox = createGitSandbox();
  const work = sandbox.clone("work");
  for (const [path, content] of Object.entries({
    "eva-widget.json": JSON.stringify(manifest),
    "schemas/habits.json": JSON.stringify({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: { name: { type: "string" }, checks: { type: "array" } },
    }),
    "index.html": "<p>habits</p>",
    "main.js": "console.log(1);",
  }))
    sandbox.write(work, path, content);
  sandbox.git(work, "add", "-A");
  sandbox.git(work, "commit", "-q", "-m", "widget");
  sandbox.git(work, "push", "-q", "origin", "main");
  home = mkdtempSync(join(tmpdir(), "eva-widget-routes-"));
  vault = join(home, "vault");
  for (const [path, content] of Object.entries({
    "Life/Habits/walk.json": JSON.stringify({ name: "Walk", checks: [], streak: 2 }),
    "Life/About me.md": "# About me\n",
    ".eva/assistant.md": "# You are Eva\n",
  })) {
    mkdirSync(dirname(join(vault, path)), { recursive: true });
    writeFileSync(join(vault, path), content);
  }
  eva = evaWith(vault);
  api = startLocalApi({
    eva,
    port: 0,
    token,
    extraHosts: ["eva.example-tailnet.ts.net"],
    allowedTailscaleIdentities: [],
  });
}, gitHookTimeoutMs);

afterEach(async () => {
  await eva.idle();
  api.stop();
  eva.stop();
  sandbox.dispose();
  rmSync(home, { recursive: true, force: true });
}, gitHookTimeoutMs);

describe("the widget list", () => {
  test("a new Eva lists the widgets that ship with her, off, in the order of the day panel", () => {
    // A home and a vault of its own: one core for each home.
    const own = join(home, "shipped");
    mkdirSync(join(own, "vault", ".eva"), { recursive: true });
    const shipped = evaWith(join(own, "vault"), true, own);
    try {
      expect(shipped.widgets?.list().map((item) => [item.name, item.state, item.sources])).toEqual([
        ["Summary", "off", ["base"]],
        ["Calendar", "off", ["base"]],
        ["Habits", "off", ["base"]],
        ["Cases", "off", ["base"]],
        ["Weather", "off", ["base"]],
      ]);
    } finally {
      shipped.stop();
    }
  });

  test("adds, checks, approves, places, turns off and removes a widget", async () => {
    await approvedSrc();
    const listed = (await (await call("/api/widgets")).json()) as { id: string; state: string }[];
    expect(listed.map((item) => [item.id, item.state])).toEqual([[id, "on"]]);
    const checked = (await (await call("/api/widgets/check", { method: "POST" })).json()) as { problems: unknown }[];
    expect(checked[0]?.problems).toEqual([]);
    const placed = await call("/api/widgets/layout", {
      method: "PUT",
      body: { computer: { [id]: { column: 2, row: 1, columns: 2, rows: 2 } }, phone: null },
    });
    expect(((await placed.json()) as { layout: unknown }[])[0]?.layout).toEqual({
      computer: { column: 2, row: 1, columns: 2, rows: 2 },
    });
    // A place or a shape out of the grid, or an unknown size, is refused, and nothing changes.
    for (const slot of [
      { column: 9, row: 1 },
      { column: 1, row: 1, columns: 5, rows: 1 },
      { column: 3, row: 1, columns: 3, rows: 1 },
      { column: 1, row: 1, columns: 1, rows: 9 },
    ]) {
      const refused = await call("/api/widgets/layout", { method: "PUT", body: { computer: { [id]: slot } } });
      expect(refused.status).toBe(400);
    }
    expect(
      (await call("/api/widgets/layout", { method: "PUT", body: { phone: { [id]: { size: "huge" } } } })).status,
    ).toBe(400);
    // The header slot beside the greeting (#1007).
    const header = await call("/api/widgets/layout", { method: "PUT", body: { header: { id } } });
    expect(((await header.json()) as { layout: unknown }[])[0]?.layout).toEqual({
      computer: { column: 2, row: 1, columns: 2, rows: 2 },
      header: true,
    });
    expect((await call("/api/widgets/layout", { method: "PUT", body: { header: { id: 7 } } })).status).toBe(400);
    expect((await call(`/api/widgets/${id}/move`, { method: "POST", body: { direction: "up" } })).status).toBe(404);
    expect((await call(`/api/widgets/${id}/enabled`, { method: "PUT", body: { enabled: false } })).status).toBe(200);
    expect((await call(`/api/widgets/${id}`, { method: "DELETE" })).status).toBe(200);
    expect(JSON.parse(readFileSync(join(vault, ".eva/widgets.json"), "utf-8"))).toEqual({ version: 1, widgets: [] });
    expect(existsSync(join(vault, "Life/Habits/walk.json"))).toBe(true);
  });

  test("checks for updates at once, raises a notice for a new permission, and keeps the old version on a refusal", async () => {
    await approvedSrc();
    const work = sandbox.clone("again");
    sandbox.write(
      work,
      "eva-widget.json",
      JSON.stringify({ ...manifest, hosts: [...manifest.hosts, { url: "https://rain.example.com", why: "Rain." }] }),
    );
    sandbox.git(work, "commit", "-q", "-am", "feat: rain");
    sandbox.git(work, "push", "-q", "origin", "main");
    const checked = (await (await call("/api/widgets/updates", { method: "POST" })).json()) as {
      update: { permissions: string[] } | null;
    }[];
    expect(checked[0]?.update?.permissions).toEqual(["Send requests to https://rain.example.com."]);
    expect(eva.status().problems.join(" ")).toContain("https://rain.example.com");
    const refused = (await (await call(`/api/widgets/${id}/refuse`, { method: "POST" })).json()) as {
      update: unknown;
    }[];
    expect(refused[0]?.update).toBeNull();
    expect(eva.status().problems.join(" ")).not.toContain("https://rain.example.com");
    expect((await call(`/api/widgets/${id}/refuse`, { method: "POST" })).status).toBe(400);
  });

  test("approves with read access only, for a conflict of the data format", async () => {
    await call("/api/widgets", { method: "POST", body: { repository: "Example-Owner/Habits" } });
    const review = (await (await call(`/api/widgets/${id}/review`)).json()) as { commit: string };
    const approved = await call(`/api/widgets/${id}/approve`, {
      method: "POST",
      body: { commit: review.commit, values: { habits: "Life/Habits" }, readOnly: true },
    });
    expect(approved.status).toBe(200);
    const bad = await call(`/api/widgets/${id}/approve`, {
      method: "POST",
      body: { commit: review.commit, values: {}, readOnly: "yes" },
    });
    expect(bad.status).toBe(400);
  });

  test("an approval writes the folder's DATA_FORMAT.md, and a new chat gets the widget line (#692)", async () => {
    await approvedSrc();
    // The approval writes the formats in the background.
    await eva.widgets?.syncFormats();
    expect(readFileSync(join(vault, "Life/Habits/DATA_FORMAT.md"), "utf-8")).toStartWith(
      "Generated by Eva. Do not edit.",
    );
    const listed = (await (await call("/api/files?path=Life/Habits")).json()) as unknown;
    expect(JSON.stringify(listed)).toContain("DATA_FORMAT.md");
    const session = eva.sessions.createSession({
      mode: "assistant",
      engine: "claude-code",
      model: "opus",
      startFolder: vault,
      source: "cli",
    });
    const widgetsPart = (await eva.sessions.context(session.id)).find((part) => part.title === "Your widgets");
    expect(widgetsPart?.text).toContain(
      "- Habits: Habits data lives in Life/Habits. Read Life/Habits/DATA_FORMAT.md before you write.",
    );
  });

  test("answers each refusal with its status and code", async () => {
    const bad = await call("/api/widgets", { method: "POST", body: { repository: "not an address" } });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { code: string }).code).toBe("widget_invalid");
    expect((await call("/api/widgets/example-owner/unknown/review")).status).toBe(404);
    await call("/api/widgets", { method: "POST", body: { repository: "example-owner/other" } });
    const needs = await call("/api/widgets/example-owner/other/enabled", { method: "PUT", body: { enabled: true } });
    expect(needs.status).toBe(409);
    expect(((await needs.json()) as { code: string }).code).toBe("widget_needs_approval");
    expect((await call("/api/widgets/example-owner/other/unknown", { method: "POST", body: {} })).status).toBe(404);
    expect((await call("/api/widgets/a/b/c/d")).status).toBe(404);
  });

  test("refuses Origin: null on every route but the widget files", async () => {
    for (const path of ["/api/widgets", "/api/status", "/api/login/device"]) {
      const response = await fetch(`${api.url}${path}`, {
        method: path === "/api/login/device" ? "POST" : "GET",
        headers: { authorization: `Bearer ${token}`, origin: "null" },
      });
      expect({ path, status: response.status }).toEqual({ path, status: 403 });
    }
  });
});

describe("the default places of a form", () => {
  test("says what each default is, and creates a missing default folder only in a place that a widget reaches", async () => {
    const places = await call("/api/widgets/places", {
      method: "POST",
      body: { paths: ["Life/Habits", "Life/Habits/walk.json", "Life/Health/Sleep", ".eva/data"] },
    });
    expect(await places.json()).toEqual({
      "Life/Habits": "folder",
      "Life/Habits/walk.json": "file",
      "Life/Health/Sleep": "missing",
      ".eva/data": null,
    });
    const created = await call("/api/widgets/folders", { method: "POST", body: { path: "Life/Health/Sleep" } });
    expect(created.status).toBe(201);
    expect(existsSync(join(vault, "Life/Health/Sleep/.gitkeep"))).toBe(true);
    const refused = await call("/api/widgets/folders", { method: "POST", body: { path: ".eva/data" } });
    expect(refused.status).toBe(400);
    expect(existsSync(join(vault, ".eva/data"))).toBe(false);
  });
});

describe("the preview of a clone", () => {
  test("serves a change that is not pushed, in a frame with the widget policy, and asks before My data", async () => {
    const project = "2026-01-01-0900-habits";
    const projectFolder = join(vault, "Projects", project);
    mkdirSync(join(projectFolder, "repos", "clone-0"), { recursive: true });
    writeFileSync(
      join(projectFolder, "AGENTS.md"),
      `---\ncreated: 2026-01-01T09:00\nstatus: active\nrepos:\n  - https://github.com/example-owner/habits\nrepo_types:\n  https://github.com/example-owner/habits: widget\n---\n\n# Habits\n`,
    );
    sandbox.git(join(projectFolder, "repos", "clone-0"), "clone", "-q", sandbox.remote, "habits");
    writeFileSync(join(projectFolder, "repos", "clone-0", "habits", "index.html"), "<p>not pushed</p>");
    const place = { project, clone: "clone-0", repository: "habits", scheme: "dark", colors: {} };
    const preview = (await (
      await call("/api/widgets/preview", { method: "POST", body: { ...place, mode: "example" } })
    ).json()) as { src: string; problems: string[] };
    expect(preview.problems).toEqual([]);
    const page = await frameCall(preview.src);
    expect(page.status).toBe(200);
    expect(await page.text()).toBe("<p>not pushed</p>");
    expect(page.headers.get("content-security-policy") ?? "").toContain("https://api.example.com");
    const mine = (await (
      await call("/api/widgets/preview", { method: "POST", body: { ...place, mode: "mine" } })
    ).json()) as { src: string | null; ask: { digest: string } | null };
    expect(mine.src).toBeNull();
    const approved = await call("/api/widgets/preview/approve", {
      method: "POST",
      body: { ...place, digest: mine.ask?.digest, values: { habits: "Life/Habits" } },
    });
    const shown = (await approved.json()) as { src: string };
    expect((await frameCall(shown.src.replace(/index\.html$/, "config.json"))).status).toBe(200);
    // The approval of a preview stays apart from the vault list.
    expect(existsSync(join(vault, ".eva/widgets.json"))).toBe(false);
  });
});

describe("the widget files", () => {
  test("serve the approved widget with its policy, no referrer and no cookie", async () => {
    const src = await approvedSrc();
    const page = await frameCall(`${src}?size=medium`);
    expect(page.status).toBe(200);
    expect(await page.text()).toBe("<p>habits</p>");
    const policy = page.headers.get("content-security-policy") ?? "";
    const base = `${api.url}${src.replace(/index\.html$/, "")}`;
    expect(policy).toContain("sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox;");
    expect(policy).toContain(`connect-src ${base} https://api.example.com`);
    expect(policy).toContain(`frame-ancestors ${api.url}`);
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect(page.headers.get("access-control-allow-origin")).toBe("null");
    expect(page.headers.get("set-cookie")).toBeNull();
    const head = await frameCall(src, "HEAD");
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });

  test("answer a preflight, and write the approved folder", async () => {
    const src = await approvedSrc();
    const base = src.replace(/index\.html$/, "");
    const preflight = await frameCall(`${base}data/habits/walk.json`, "OPTIONS");
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-methods")).toBe("GET, POST, PUT, DELETE");
    const write = await frameCall(
      `${base}data/habits/walk.json`,
      "PUT",
      JSON.stringify({ name: "Walk", checks: [{ date: "2026-10-14" }] }),
    );
    expect(write.status).toBe(204);
    expect(JSON.parse(readFileSync(join(vault, "Life/Habits/walk.json"), "utf-8"))).toMatchObject({ streak: 2 });
    expect((await frameCall(`${base}data/habits/AGENTS.md`, "PUT", "# Rules")).status).toBe(403);
    const large = await frameCall(`${base}data/habits/big.json`, "PUT", "x".repeat(5 * 1024 * 1024 + 1));
    expect(large.status).toBe(413);
    expect((await frameCall(`${base}data/habits/%2e%2e/About%20me.md`)).status).toBe(404);
    expect((await frameCall(`${base}data/habits/%E0`)).status).toBe(400);
    expect(await (await frameCall(`${base}eva/theme.css`)).text()).toContain("--bg: #000000;");
  });

  test("stop a body at the limit, also with no length, and read none for a dead token", async () => {
    const src = await approvedSrc();
    const base = src.replace(/index\.html$/, "");
    const chunk = new Uint8Array(1024 * 1024).fill(32);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < 6; index += 1) controller.enqueue(chunk);
        controller.close();
      },
    });
    const chunked = await fetch(`${api.url}${base}data/habits/big.json`, {
      method: "PUT",
      headers: { origin: "null" },
      body: stream,
    });
    expect(chunked.status).toBe(413);
    const dead = await frameCall(`/widgets/${"b".repeat(43)}/data/habits/x.json`, "PUT", "{}");
    expect(dead.status).toBe(404);
    const empty = await fetch(`${api.url}${base}data/habits/empty.json`, {
      method: "PUT",
      headers: { origin: "null" },
    });
    expect(empty.status).toBe(400);
  });

  test("refuse a page of its own, another site, an unknown host and an unknown token", async () => {
    const src = await approvedSrc();
    expect((await frameCall(src, "GET", undefined, { "sec-fetch-dest": "document" })).status).toBe(403);
    expect((await frameCall(src, "GET", undefined, { origin: "https://evil.example" })).status).toBe(403);
    expect((await frameCall(src, "GET", undefined, { host: "evil.example" })).status).toBe(403);
    expect((await frameCall(`/widgets/${"a".repeat(43)}/index.html`)).status).toBe(404);
    expect((await frameCall(`/widgets/${"a".repeat(43)}/index.html`, "OPTIONS")).status).toBe(404);
    expect((await frameCall("/widgets/short/index.html")).status).toBe(404);
    // A request with no Origin, such as the frame's own page load, passes.
    expect((await fetch(`${api.url}${src}`)).status).toBe(200);
  });

  test("stop at once when the widget turns off or the page releases the token", async () => {
    const src = await approvedSrc();
    const tokenOf = src.split("/")[2] ?? "";
    expect((await call("/api/widgets/frames/release", { method: "POST", body: { tokens: [tokenOf] } })).status).toBe(
      204,
    );
    expect((await frameCall(src)).status).toBe(404);
    const again = (await (await call("/api/widgets/frames", { method: "POST", body: { scheme: "light" } })).json()) as {
      src: string;
    }[];
    const next = again[0]?.src ?? "";
    expect((await frameCall(next)).status).toBe(200);
    await call(`/api/widgets/${id}/enabled`, { method: "PUT", body: { enabled: false } });
    expect((await frameCall(next)).status).toBe(404);
  });

  test("a calendar widget reads the person's events and tasks through Eva's own Google login, with no token in the answer", async () => {
    const google = fakeGoogle();
    try {
      const client = { clientId: "123456789012-clientid.apps.googleusercontent.com", clientSecret: "GOCSPX-secret" };
      const googleConfig = {
        ...defaultConfig.google,
        email: "person@example.com",
        services: ["calendar" as const, "tasks" as const],
      };
      const credentials = googleCredentialsFolder(homePaths(home));
      mkdirSync(credentials, { recursive: true });
      writeFileSync(
        join(credentials, "person@example.com.json"),
        JSON.stringify({
          refresh_token: "the-refresh-token",
          client_id: client.clientId,
          client_secret: client.clientSecret,
          scopes: googleScopes(googleConfig),
        }),
      );
      google.calendarList = [{ id: "work", summary: "Work", primary: true, selected: true, timeZone: "UTC" }];
      google.calendarEvents.set("work", [
        {
          id: "standup",
          summary: "Standup",
          start: { dateTime: "2026-10-14T09:00:00Z" },
          end: { dateTime: "2026-10-14T09:15:00Z" },
        },
      ]);
      google.taskLists = [{ id: "home", title: "Home" }];
      google.tasks.set("home", [{ id: "water", title: "Water the plants", due: "2026-10-14T00:00:00.000Z" }]);
      api.stop();
      eva.stop();
      eva = new Eva({
        paths: homePaths(home),
        config: {
          ...defaultConfig,
          vaultPath: vault,
          timeZone: "UTC",
          sync: { ...defaultConfig.sync, enabled: false },
          google: googleConfig,
        },
        secrets: { googleOauthClientId: client.clientId, googleOauthClientSecret: client.clientSecret },
        engines: [new FakeEngine((request) => FakeEngine.answer(request, "answer"))],
        runner: systemProcessRunner,
        processEnvironment: gitEnvironment,
        now: () => new Date("2026-10-14T10:30:00Z"),
        basePrompt: "Base.",
        widgetRemote: () => sandbox.remote,
        baseWidgets: [],
        githubRequest: () => Promise.resolve({ status: 404, body: "" }),
        googleBaseUrl: google.url,
      });
      api = startLocalApi({ eva, port: 0, token, extraHosts: [], allowedTailscaleIdentities: [] });
      const work = sandbox.clone("calendar");
      const calendar = {
        id: "calendar",
        type: "eva-google-calendar",
        access: "read",
        label: "Calendar",
        description: "Your Google Calendar.",
        why: "The widget shows your events.",
        required: true,
      };
      const tasks = { ...calendar, id: "tasks", type: "eva-google-tasks", label: "Tasks", required: false };
      sandbox.write(
        work,
        "eva-widget.json",
        JSON.stringify({ ...manifest, contract: 4, inputs: [...manifest.inputs, calendar, tasks] }),
      );
      sandbox.git(work, "commit", "-q", "-am", "feat: calendar");
      sandbox.git(work, "push", "-q", "origin", "main");
      const base = (await approvedSrc()).replace(/index\.html$/, "");

      const events = await frameCall(`${base}eva/google-calendar/events.json?from=2026-10-14&to=2026-10-14`);
      const body = await events.text();
      expect(events.status).toBe(200);
      expect(JSON.parse(body)).toEqual([
        {
          id: "standup",
          calendarId: "work",
          title: "Standup",
          startAt: "2026-10-14T09:00:00Z",
          endAt: "2026-10-14T09:15:00Z",
          place: null,
          link: null,
          description: null,
          project: null,
        },
      ]);
      expect(body).not.toContain("the-access-token");
      expect((await frameCall(`${base}eva/google-calendar/events.json`)).status).toBe(400);

      const due = await frameCall(`${base}eva/google-tasks/tasks.json?from=2026-10-14&to=2026-10-14`);
      expect(due.status).toBe(200);
      expect(await due.json()).toEqual([
        {
          id: "water",
          listId: "home",
          title: "Water the plants",
          dueDate: "2026-10-14",
          completed: false,
          completedAt: null,
          notes: null,
          link: null,
        },
      ]);
      expect(await (await frameCall(`${base}eva/google-tasks/lists.json`)).json()).toEqual([
        { id: "home", name: "Home" },
      ]);
    } finally {
      google.stop();
    }
  });

  test("a task app widget reads what the owner's command prints, and the page cannot change the command (#1144)", async () => {
    // The owner's own file: Eva reads the command from it at each run.
    const script = [
      "const fs = require('node:fs');",
      "fs.appendFileSync(process.env.EVA_HOME + '/runs.txt', 'run\\n');",
      "console.log(JSON.stringify({ home: process.env.EVA_HOME === process.cwd(), tasks: [{ title: 'Call the plumber' }] }));",
    ].join(" ");
    saveConfig(homePaths(home), {
      ...defaultConfig,
      vaultPath: vault,
      taskApp: { command: [process.execPath, "-e", script] },
    });
    const work = sandbox.clone("task-app");
    const taskApp = {
      id: "taskApp",
      type: "eva-task-app",
      label: "Task app",
      description: "The tasks of your task app.",
      why: "The widget shows your tasks.",
      required: false,
    };
    sandbox.write(
      work,
      "eva-widget.json",
      JSON.stringify({ ...manifest, contract: 6, inputs: [...manifest.inputs, taskApp] }),
    );
    sandbox.git(work, "commit", "-q", "-am", "feat: task app");
    sandbox.git(work, "push", "-q", "origin", "main");
    const base = (await approvedSrc()).replace(/index\.html$/, "");
    // A broken file of tokens does not concern the task app.
    writeFileSync(homePaths(home).secrets, "{ broken");
    // Nor does a broken settings file in the vault: the vault never holds the command.
    mkdirSync(dirname(vaultSettingsPath(vault)), { recursive: true });
    for (const file of [vaultSettingsPath(vault), join(vault, ".eva", "settings.json")])
      writeFileSync(file, "{ broken");

    const answers = await Promise.all([frameCall(`${base}eva/task-app.json`), frameCall(`${base}eva/task-app.json`)]);
    for (const answer of answers) {
      expect(answer.status).toBe(200);
      expect(await answer.json()).toEqual({ home: true, tasks: [{ title: "Call the plumber" }] });
    }
    expect(readFileSync(join(home, "runs.txt"), "utf-8")).toBe("run\n");

    const refused = await call("/api/settings", { method: "PUT", body: { taskApp: { command: ["other-program"] } } });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    const saved = JSON.parse(readFileSync(homePaths(home).config, "utf-8")) as { taskApp: { command: string[] } };
    expect(saved.taskApp.command[0]).toBe(process.execPath);

    // An invalid config.json fails closed: the old command does not run, and the widget gets 502.
    writeFileSync(homePaths(home).config, "{ broken");
    expect((await frameCall(`${base}eva/task-app.json`)).status).toBe(502);
    expect(readFileSync(join(home, "runs.txt"), "utf-8")).toBe("run\n");
  });

  test("a calendar widget with write access adds, changes and deletes an event, and only it (#974)", async () => {
    const google = fakeGoogle();
    const logged: string[] = [];
    try {
      const client = { clientId: "123456789012-clientid.apps.googleusercontent.com", clientSecret: "GOCSPX-secret" };
      const googleConfig = {
        ...defaultConfig.google,
        email: "person@example.com",
        services: ["calendar" as const],
        access: { ...defaultConfig.google.access, calendar: "full" as const },
      };
      const credentials = googleCredentialsFolder(homePaths(home));
      mkdirSync(credentials, { recursive: true });
      writeFileSync(
        join(credentials, "person@example.com.json"),
        JSON.stringify({
          refresh_token: "the-refresh-token",
          client_id: client.clientId,
          client_secret: client.clientSecret,
          scopes: googleScopes(googleConfig),
        }),
      );
      google.calendarList = [
        { id: "work", summary: "Work", primary: true, selected: true, timeZone: "UTC", accessRole: "owner" },
      ];
      api.stop();
      eva.stop();
      eva = new Eva({
        paths: homePaths(home),
        config: {
          ...defaultConfig,
          vaultPath: vault,
          timeZone: "UTC",
          sync: { ...defaultConfig.sync, enabled: false },
          google: googleConfig,
        },
        secrets: { googleOauthClientId: client.clientId, googleOauthClientSecret: client.clientSecret },
        engines: [new FakeEngine((request) => FakeEngine.answer(request, "answer"))],
        runner: systemProcessRunner,
        processEnvironment: gitEnvironment,
        now: () => new Date("2026-10-14T10:30:00Z"),
        basePrompt: "Base.",
        widgetRemote: () => sandbox.remote,
        baseWidgets: [],
        githubRequest: () => Promise.resolve({ status: 404, body: "" }),
        googleBaseUrl: google.url,
      });
      api = startLocalApi({
        eva,
        port: 0,
        token,
        extraHosts: [],
        allowedTailscaleIdentities: [],
        logger: { log: (level, message, details) => logged.push(`${level} ${message} ${JSON.stringify(details)}`) },
      });
      const work = sandbox.clone("calendar");
      const calendar = {
        id: "calendar",
        type: "eva-google-calendar",
        access: "read",
        label: "Calendar",
        description: "Your Google Calendar.",
        why: "The widget adds your events.",
        required: true,
      };
      const publish = (access: "read" | "write"): void => {
        sandbox.write(
          work,
          "eva-widget.json",
          JSON.stringify({ ...manifest, contract: 5, inputs: [...manifest.inputs, { ...calendar, access }] }),
        );
        sandbox.git(work, "commit", "-q", "-am", `feat: calendar ${access}`);
        sandbox.git(work, "push", "-q", "origin", "main");
      };
      const event = JSON.stringify({
        calendarId: "work",
        title: "Planning with the team",
        place: "Room B",
        startAt: "2026-10-15T10:00:00Z",
        endAt: "2026-10-15T11:00:00Z",
        guests: ["guest@example.com"],
      });

      // A read approval writes nothing, also with a body that needs no preflight.
      publish("read");
      const reader = (await approvedSrc()).replace(/index\.html$/, "");
      const plain = { "content-type": "text/plain" };
      expect((await frameCall(`${reader}eva/google-calendar/events.json`, "POST", event, plain)).status).toBe(405);
      expect((await frameCall(`${reader}eva/google-calendar/events/standup.json`, "PUT", event)).status).toBe(405);
      expect(google.calendarWrites).toEqual([]);

      publish("write");
      await call(`/api/widgets/${id}`, { method: "DELETE" });
      const writer = (await approvedSrc()).replace(/index\.html$/, "");
      // The token of the read approval died with its commit.
      expect((await frameCall(`${reader}eva/google-calendar/events.json`, "POST", event, plain)).status).toBe(404);
      // Another site, a page of its own, an unknown host and a dead token never reach Google.
      const created = `${writer}eva/google-calendar/events.json`;
      expect((await frameCall(created, "POST", event, { ...plain, origin: "https://evil.example" })).status).toBe(403);
      expect((await frameCall(created, "POST", event, { "sec-fetch-dest": "document" })).status).toBe(403);
      expect((await frameCall(created, "POST", event, { host: "evil.example" })).status).toBe(403);
      const dead = `/widgets/${"c".repeat(43)}/eva/google-calendar/events.json`;
      expect((await frameCall(dead, "POST", event, plain)).status).toBe(404);
      expect((await frameCall(dead, "OPTIONS")).status).toBe(404);
      const large = await frameCall(created, "POST", "x".repeat(5 * 1024 * 1024 + 1));
      expect(large.status).toBe(413);
      // Under the cap of the route, over the cap of an event.
      expect((await frameCall(created, "POST", JSON.stringify({ note: "x".repeat(70 * 1024) }))).status).toBe(413);
      expect(google.calendarWrites).toEqual([]);

      const answer = await frameCall(created, "POST", event, { "content-type": "application/json" });
      const answerText = await answer.text();
      expect(answer.status).toBe(201);
      expect(JSON.parse(answerText)).toMatchObject({ id: "created-1", title: "Planning with the team", project: null });
      expect(answerText).not.toContain("the-access-token");
      expect(google.calendarWrites[0]?.query.get("sendUpdates")).toBe("none");
      // The widget shows its own event at once.
      const read = await frameCall(`${writer}eva/google-calendar/events.json?from=2026-10-15&to=2026-10-15`);
      expect(((await read.json()) as { id: string }[]).map((each) => each.id)).toEqual(["created-1"]);

      const changed = await frameCall(
        `${writer}eva/google-calendar/events/created-1.json`,
        "PUT",
        JSON.stringify({ calendarId: "work", title: "Planning", sendInvitations: true }),
      );
      expect(changed.status).toBe(200);
      expect(google.calendarWrites[1]?.query.get("sendUpdates")).toBe("all");
      const removed = await frameCall(
        `${writer}eva/google-calendar/events/created-1.json?calendarId=work&sendInvitations=true`,
        "DELETE",
      );
      expect(removed.status).toBe(204);
      expect(google.calendarWrites.map((write) => write.method)).toEqual(["POST", "PATCH", "DELETE"]);

      // Google fails: the widget gets 502, and Eva logs nothing, so no event text and no token.
      google.calendarWriteStatus = { status: 500, reason: "backendError", message: "Planning with the team" };
      const failed = await frameCall(created, "POST", event);
      expect(failed.status).toBe(502);
      expect(await failed.text()).toBe("");
      expect(logged).toEqual([]);
    } finally {
      google.stop();
    }
  });
});
