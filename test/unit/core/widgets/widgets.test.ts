import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Project } from "../../../../src/core/projects/project-catalog.ts";
import type { LastLocation } from "../../../../src/core/vault/about-me.ts";
import { WidgetApprovals } from "../../../../src/core/widgets/widget-approvals.ts";
import { WidgetCopies } from "../../../../src/core/widgets/widget-copies.ts";
import { WidgetUpdates } from "../../../../src/core/widgets/widget-updates.ts";
import type { GithubRequest } from "../../../../src/core/projects/repository-facts.ts";
import { readWidgetList, widgetListPath, writeWidgetList } from "../../../../src/core/widgets/widget-list.ts";
import { widgetTheme } from "../../../../src/core/widgets/widget-policy.ts";
import { Widgets, type WidgetsOptions } from "../../../../src/core/widgets/widgets.ts";
import { EvaError, isEvaError } from "../../../../src/shared/errors.ts";
import { noCalendar, type CalendarSource } from "../../../../src/core/google/google-calendar.ts";
import type { TasksSource } from "../../../../src/core/google/google-tasks.ts";
import type { TaskAppSource } from "../../../../src/core/widgets/widget-task-app.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { createGitSandbox, gitEnvironment, gitHookTimeoutMs, type GitSandbox } from "../../../support/git-sandbox.ts";

const habitsId = "example-owner/habits";
const ownHosts = ["127.0.0.1", "localhost"];
const theme = widgetTheme("dark", { "--bg": "#000000" });

const manifest = {
  contract: 1,
  name: "Habits",
  size: "medium",
  inputs: [
    {
      id: "title",
      type: "text",
      label: "Title",
      description: "The heading.",
      why: "The widget shows it.",
      required: false,
    },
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
    {
      id: "location",
      type: "eva-location",
      label: "Location",
      description: "Your last location.",
      why: "The widget shows where you are.",
      required: false,
    },
  ],
  hosts: [{ url: "https://api.example.com", why: "The widget reads the weather." }],
};
const habitSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  properties: { name: { type: "string" }, checks: { type: "array" } },
};

let sandbox: GitSandbox;
let work: string;
let folder: string;
let vault: string;
let now: Date;
let location: LastLocation | null;
let projects: Project[];
let options: WidgetsOptions;
let widgets: Widgets;

function commit(files: Readonly<Record<string, string>>): string {
  for (const [path, content] of Object.entries(files)) sandbox.write(work, path, content);
  sandbox.git(work, "add", "-A");
  sandbox.git(work, "commit", "-q", "-m", "widget");
  sandbox.git(work, "push", "-q", "origin", "main");
  return sandbox.git(work, "rev-parse", "HEAD");
}

function vaultFile(path: string, content: string): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true });
  writeFileSync(join(vault, path), content);
}

function text(body: string | Uint8Array | undefined): string {
  return typeof body === "string" ? body : Buffer.from(body ?? new Uint8Array()).toString();
}

async function failure(work: () => unknown): Promise<unknown> {
  try {
    await work();
  } catch (error) {
    return error;
  }
  throw new Error("The call was expected to fail.");
}

function project(repos: readonly string[], types: Readonly<Record<string, string>>): Project {
  return { frontMatter: { repos, repoTypes: types } } as unknown as Project;
}

async function approveHabits(
  values: Record<string, string | number | boolean> = { habits: "Life/Habits" },
): Promise<string> {
  const review = await widgets.review(habitsId, ownHosts);
  await widgets.approve(habitsId, review.commit, values, ownHosts);
  const token = widgets.frames(theme, [])[0]?.token;
  if (token === null || token === undefined) throw new Error("The widget must have a token.");
  return token;
}

beforeEach(() => {
  sandbox = createGitSandbox();
  work = sandbox.clone("work");
  commit({
    "eva-widget.json": JSON.stringify(manifest),
    "schemas/habits.json": JSON.stringify(habitSchema),
    "index.html": "<p>habits</p>",
    "main.js": "console.log(1);",
    "config.json": '{"habits":"mock"}',
    "data/habits/index.json": '["mock.json"]',
    "eva/theme.css": ":root{}",
  });
  folder = mkdtempSync(join(tmpdir(), "eva-widgets-"));
  vault = join(folder, "vault");
  vaultFile("Life/Habits/walk.json", JSON.stringify({ name: "Walk", checks: [], streak: 2 }));
  vaultFile("Life/About me.md", "# About me\n");
  vaultFile("Notes/other.json", "{}");
  mkdirSync(join(vault, ".eva"), { recursive: true });
  now = new Date("2026-01-01T09:00:00Z");
  location = { latitude: 37.77, longitude: -122.42, accuracy: 30, at: "2026-01-01T08:00:00Z", source: "web" };
  projects = [];
  options = {
    vaultPath: vault,
    approvals: new WidgetApprovals(join(folder, "state", "widget-approvals.json")),
    copies: new WidgetCopies({
      folder: join(folder, "widgets"),
      runner: systemProcessRunner,
      environment: gitEnvironment,
      remoteOf: () => sandbox.remote,
    }),
    projects: () => projects,
    baseWidgets: [
      { url: "https://github.com/example-owner/base-widget", name: "Base" },
      { url: "not an address", name: "Broken" },
    ],
    location: () => location,
    exclusive: (work) => Promise.resolve().then(work),
    redact: (value) => value.replaceAll("ghp_secret", "[hidden]"),
    now: () => now,
  };
  widgets = new Widgets(options);
  widgets.add("https://github.com/Example-Owner/Habits");
}, gitHookTimeoutMs);

afterEach(() => {
  sandbox.dispose();
  rmSync(folder, { recursive: true, force: true });
});

describe("the list", () => {
  test("shows the vault entries, then each widget project, then each base widget, each once", () => {
    projects = [
      project(
        [
          "https://github.com/example-owner/project-widget",
          "https://github.com/example-owner/app",
          "https://github.com/example-owner/habits",
        ],
        {
          "https://github.com/example-owner/project-widget": "widget",
          "https://github.com/example-owner/app": "standard",
          "https://github.com/example-owner/habits": "widget",
        },
      ),
    ];
    expect(widgets.list() as unknown).toEqual([
      {
        id: habitsId,
        repository: "https://github.com/Example-Owner/Habits",
        owner: "Example-Owner",
        name: "Habits",
        sources: ["list", "project"],
        state: "off",
        size: null,
        layout: {},
        problems: null,
        update: null,
        checkProblem: null,
      },
      expect.objectContaining({ id: "example-owner/project-widget", sources: ["project"], state: "off" }),
      expect.objectContaining({ id: "example-owner/base-widget", sources: ["base"], state: "off" }),
    ]);
  });

  test("shows a base widget by its name before Eva reads its manifest", () => {
    expect(widgets.list().find((item) => item.id === "example-owner/base-widget")?.name).toBe("Base");
  });

  test("adds a widget only once, and only by a GitHub address", async () => {
    expect(isEvaError(await failure(() => widgets.add("example-owner/HABITS")), "widget_invalid")).toBe(true);
    expect(isEvaError(await failure(() => widgets.add("https://example.com/x")), "widget_invalid")).toBe(true);
    expect(isEvaError(await failure(() => widgets.review("example-owner/unknown", ownHosts)), "widget_not_found")).toBe(
      true,
    );
  });

  test("a base widget that turns on takes its place among the base widgets of the vault list", async () => {
    const base = (name: string): string => `https://github.com/example-owner/${name}`;
    widgets = new Widgets({
      ...options,
      baseWidgets: [
        { url: base("first"), name: "First" },
        { url: base("second"), name: "Second" },
        { url: base("third"), name: "Third" },
      ],
    });
    for (const name of ["third", "first", "second"]) {
      const id = `example-owner/${name}`;
      const review = await widgets.review(id, ownHosts);
      await widgets.approve(id, review.commit, { habits: "Life/Habits" }, ownHosts);
    }
    // The person's own widget keeps its place; the base widgets keep the order of the base list.
    expect(readWidgetList(vault).map((entry) => entry.id)).toEqual([
      habitsId,
      "example-owner/first",
      "example-owner/second",
      "example-owner/third",
    ]);
  });

  test("saves the layout of each form apart, and a reset clears one form", () => {
    let items = widgets.saveLayout({
      computer: {
        [habitsId]: { column: 2, row: 1, columns: 1, rows: 2 },
        "example-owner/unknown": { column: 1, row: 1 },
      },
    });
    expect(items[0]?.layout).toEqual({ computer: { column: 2, row: 1, columns: 1, rows: 2 } });
    items = widgets.saveLayout({ phone: { [habitsId]: { column: 1, row: 2, columns: 2, rows: 1 } } });
    expect(items[0]?.layout).toEqual({
      computer: { column: 2, row: 1, columns: 1, rows: 2 },
      phone: { column: 1, row: 2, columns: 2, rows: 1 },
    });
    // The layout stays when the widget turns off and on: only a remove drops it.
    widgets.setEnabled(habitsId, false);
    expect(readWidgetList(vault)[0]?.layout).toEqual(items[0]?.layout);
    items = widgets.saveLayout({ computer: null });
    expect(items[0]?.layout).toEqual({ phone: { column: 1, row: 2, columns: 2, rows: 1 } });
    expect(readWidgetList(vault).map((entry) => entry.id)).toEqual([habitsId]);
  });

  test("saves the widget of the header slot, an empty slot, and a reset to the default (#1007)", () => {
    let items = widgets.saveLayout({ header: { id: habitsId } });
    expect(items[0]?.layout).toEqual({ header: true });
    // An empty slot drops the choice of a widget that is not of the size header: the default leaves it out.
    items = widgets.saveLayout({ header: { id: null } });
    expect(items[0]?.layout).toEqual({});
    widgets.saveLayout({ header: { id: habitsId } });
    items = widgets.saveLayout({ header: null });
    expect(items[0]?.layout).toEqual({});
  });
});

describe("the review and the approval", () => {
  test("shows the manifest at the newest commit, with the values of the vault", async () => {
    const review = await widgets.review(habitsId, ownHosts);
    expect(review).toMatchObject({ id: habitsId, owner: "Example-Owner", problems: [], values: {} });
    expect(review.manifest?.name).toBe("Habits");
    expect(review.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(widgets.list()[0]).toMatchObject({ size: "medium", problems: [] });
  });

  test("names each problem, and a widget with a problem cannot turn on", async () => {
    commit({
      "eva-widget.json": JSON.stringify({
        ...manifest,
        hosts: [{ url: "https://printer.local", why: "x" }],
        entry: "app.html",
      }),
      "schemas/habits.json": JSON.stringify({ type: "object", properties: { temp: {} } }),
    });
    const review = await widgets.review(habitsId, ownHosts);
    expect(review.manifest).toBeNull();
    expect(review.problems.join(" ")).toContain("printer.local");
    expect(review.problems.join(" ")).toContain("app.html");
    expect(review.problems.join(" ")).toContain('"temp"');
    expect(
      isEvaError(await failure(() => widgets.approve(habitsId, review.commit, {}, ownHosts)), "widget_invalid"),
    ).toBe(true);
    commit({ "eva-widget.json": "{ broken" });
    expect((await widgets.review(habitsId, ownHosts)).problems).toEqual(["eva-widget.json is not valid JSON."]);
  });

  test("a page that the widget route cannot serve is a problem", async () => {
    for (const entry of ["data/app.html", "Eva/app.html", ".hidden.html"]) {
      commit({ "eva-widget.json": JSON.stringify({ ...manifest, entry }), [entry]: "<p>x</p>" });
      const review = await widgets.review(habitsId, ownHosts);
      expect(review.problems.some((problem) => problem.startsWith("Eva cannot serve the page"))).toBe(true);
    }
  });

  test("a failed read shows its reason in the list", async () => {
    options = {
      ...options,
      copies: new WidgetCopies({
        ...{ folder: join(folder, "w2"), runner: systemProcessRunner, environment: gitEnvironment },
        remoteOf: () => join(folder, "none"),
      }),
    };
    widgets = new Widgets(options);
    const items = await widgets.reviewAll(ownHosts);
    expect(items[0]?.problems?.[0]).toContain("Eva cannot read");
    // The reason stays for a while, so each open of the list does not read the network again.
    expect((await widgets.reviewAll(ownHosts))[0]?.problems?.[0]).toContain("Eva cannot read");
  });

  test("approves at the reviewed commit, turns the widget on and installs that commit", async () => {
    const review = await widgets.review(habitsId, ownHosts);
    commit({ "index.html": "<p>newer</p>" });
    const items = await widgets.approve(
      habitsId,
      review.commit,
      { habits: " Life/Habits ", title: "Mine", extra: "x" },
      ownHosts,
    );
    expect(items[0]).toMatchObject({ state: "on", size: "medium", name: "Habits" });
    expect(readWidgetList(vault)[0]).toMatchObject({ enabled: true, inputs: { habits: "Life/Habits", title: "Mine" } });
    const record = options.approvals.get(habitsId);
    expect(record).toMatchObject({
      commit: review.commit,
      location: true,
      hosts: ["https://api.example.com"],
      paths: [
        {
          input: "habits",
          type: "folder",
          path: "Life/Habits",
          access: "write",
          files: "*.json",
          schema: "schemas/habits.json",
        },
      ],
    });
    const token = widgets.frames(theme, [])[0]?.token ?? "";
    expect(text((await widgets.serve(token, "index.html", "GET", null))?.body)).toBe("<p>habits</p>");
  });

  test("refuses a stale commit and each input value that does not fit", async () => {
    const review = await widgets.review(habitsId, ownHosts);
    expect(
      await failure(() => widgets.approve(habitsId, "c".repeat(40), { habits: "Life/Habits" }, ownHosts)),
    ).toHaveProperty("message", "The widget changed. Open it again.");
    for (const [values, reason] of [
      [{}, "Habits folder needs a value."],
      [{ habits: "  " }, "Habits folder needs a value."],
      [{ habits: "Life" }, null],
      [{ habits: "Life/About me.md" }, "may not reach"],
      [{ habits: "Scratch" }, "may not reach"],
      [{ habits: "Life/Habits/walk.json" }, "pick a folder"],
      [{ habits: "Life/Missing" }, "pick a folder"],
      [{ habits: 3 }, "pick a place"],
      [{ habits: "Life/Habits", title: 4 }, "give a text"],
    ] as const) {
      const result = await failure(() => widgets.approve(habitsId, review.commit, values, ownHosts)).catch(
        (error: unknown) => error,
      );
      if (reason === null) expect(result).toBeInstanceOf(Error);
      else expect((result as Error).message).toContain(reason);
    }
  });

  test("checks each kind of input", async () => {
    const inputs = [
      { id: "count", type: "number", label: "Count", description: "d", why: "w", required: false },
      { id: "show", type: "boolean", label: "Show", description: "d", why: "w", required: false },
      { id: "mode", type: "choice", label: "Mode", description: "d", why: "w", required: false, choices: ["a", "b"] },
      { id: "site", type: "url", label: "Site", description: "d", why: "w", required: false },
      {
        id: "day",
        type: "file",
        label: "Day",
        description: "d",
        why: "w",
        required: false,
        access: "write",
        schema: "schemas/habits.json",
      },
      { id: "notes", type: "file", label: "Notes", description: "d", why: "w", required: false, access: "read" },
    ];
    commit({ "eva-widget.json": JSON.stringify({ ...manifest, hosts: [], inputs }) });
    const review = await widgets.review(habitsId, ownHosts);
    for (const [values, reason] of [
      [{ count: "x" }, "give a number"],
      [{ count: Number.POSITIVE_INFINITY }, "give a number"],
      [{ show: "yes" }, "give yes or no"],
      [{ mode: "c" }, "pick one of the choices"],
      [{ site: "not a site" }, "give a web address"],
      [{ day: "Notes" }, "pick a file, not a folder"],
      [{ day: "Notes/AGENTS.md" }, "JSON or YAML"],
      [{ notes: "Notes/missing.md" }, "pick a file that exists"],
    ] as const) {
      expect(
        ((await failure(() => widgets.approve(habitsId, review.commit, values, ownHosts))) as Error).message,
      ).toContain(reason);
    }
    await widgets.approve(
      habitsId,
      review.commit,
      {
        count: 3,
        show: false,
        mode: "b",
        site: "https://example.com",
        day: "Notes/day.json",
        notes: "Notes/other.json",
      },
      ownHosts,
    );
    expect(options.approvals.get(habitsId)?.location).toBe(false);
    expect(readWidgetList(vault)[0]?.inputs).toEqual({
      count: 3,
      show: false,
      mode: "b",
      site: "https://example.com",
      day: "Notes/day.json",
      notes: "Notes/other.json",
    });
  });
});

test("an input id such as constructor reads only the value that the person gave", async () => {
  const inputs = [{ id: "constructor", type: "text", label: "Name", description: "d", why: "w", required: false }];
  commit({ "eva-widget.json": JSON.stringify({ ...manifest, hosts: [], inputs }) });
  const review = await widgets.review(habitsId, ownHosts);
  await widgets.approve(habitsId, review.commit, {}, ownHosts);
  expect(readWidgetList(vault)[0]?.inputs).toEqual({});
});

describe("on, off and remove", () => {
  test("turning off ends the token at once; turning on again asks nothing and keeps the place", async () => {
    widgets.add("example-owner/second");
    const token = await approveHabits();
    widgets.setEnabled(habitsId, false);
    expect(await widgets.serve(token, "index.html", "GET", null)).toBeNull();
    expect(widgets.frames(theme, [])).toEqual([]);
    widgets.setEnabled(habitsId, true);
    expect(readWidgetList(vault).map((entry) => entry.id)).toEqual([habitsId, "example-owner/second"]);
    expect(widgets.frames(theme, [token])[0]?.token).not.toBe(token);
    expect(
      isEvaError(await failure(() => widgets.setEnabled("example-owner/second", true)), "widget_needs_approval"),
    ).toBe(true);
    expect(
      isEvaError(await failure(() => widgets.setEnabled("example-owner/base-widget", true)), "widget_needs_approval"),
    ).toBe(true);
  });

  test("removing drops the approval, the copy and the entry, and keeps the person's data", async () => {
    projects = [
      project(["https://github.com/example-owner/habits"], { "https://github.com/example-owner/habits": "widget" }),
    ];
    const token = await approveHabits();
    expect(existsSync(join(folder, "widgets", "example-owner", "habits"))).toBe(true);
    const items = widgets.remove(habitsId);
    expect(await widgets.serve(token, "index.html", "GET", null)).toBeNull();
    expect(options.approvals.get(habitsId)).toBeNull();
    expect(existsSync(join(folder, "widgets", "example-owner", "habits"))).toBe(false);
    expect(readWidgetList(vault)).toEqual([]);
    expect(existsSync(join(vault, "Life/Habits/walk.json"))).toBe(true);
    // A widget project stays in the list, off.
    expect(items[0]).toMatchObject({ id: habitsId, sources: ["project"], state: "off" });
  });
});

describe("the grid", () => {
  test("a widget on in the vault with no approval here shows a card to approve", () => {
    writeWidgetList(vault, [{ ...(readWidgetList(vault)[0] ?? ({} as never)), enabled: true }]);
    expect(widgets.frames(theme, [])).toEqual([
      { id: habitsId, name: "Habits", size: "small", layout: {}, src: null, token: null, asks: [] },
    ]);
    expect(widgets.list()[0]?.state).toBe("approve");
  });

  test("the frame of an approved widget carries its approved asks, so the page answers them", async () => {
    const asks = [
      { type: "open", why: "Opens a habit's file." },
      { type: "chat", why: "Starts a chat about a habit." },
    ];
    commit({ "eva-widget.json": JSON.stringify({ ...manifest, contract: 3, asks }) });
    await approveHabits();
    expect(widgets.frames(theme, [])[0]?.asks).toEqual(["chat", "open"]);
  });

  test("a base widget on in the vault with no approval here shows its own name", () => {
    writeWidgetList(vault, [
      {
        id: "example-owner/base-widget",
        repository: "https://github.com/example-owner/base-widget",
        enabled: true,
        inputs: {},
      },
    ]);
    expect(widgets.frames(theme, [])[0]?.name).toBe("Base");
  });

  test("keeps a working token, renews an old one, and releases tokens", async () => {
    const token = await approveHabits();
    const [frame] = widgets.frames(theme, [token]);
    expect(frame).toEqual({
      id: habitsId,
      name: "Habits",
      size: "medium",
      layout: {},
      src: `/widgets/${token}/index.html`,
      token,
      asks: [],
    });
    expect(widgets.frames(theme, ["unknown"])[0]?.token).not.toBe(token);
    now = new Date(now.getTime() + 5.5 * 60 * 60_000);
    expect(widgets.frames(theme, [token])[0]?.token).not.toBe(token);
    // After 6 hours a token ends.
    now = new Date(now.getTime() + 60 * 60_000);
    expect(widgets.isLive(token)).toBe(false);
    const fresh = widgets.frames(theme, [])[0]?.token ?? "";
    expect(widgets.isLive(fresh)).toBe(true);
    widgets.release([fresh]);
    expect(widgets.isLive(fresh)).toBe(false);
    expect(widgets.hostsOf(fresh)).toEqual([]);
  });
});

describe("the widget's own state", () => {
  test("eva/state.json keeps a state in the vault, needs no permission, and goes with Remove", async () => {
    const token = await approveHabits();
    expect(text((await widgets.serve(token, "eva/state.json", "GET", null))?.body)).toBe("{}");
    const body = new TextEncoder().encode('{ "hiddenCalendars": ["work"] }');
    expect((await widgets.serve(token, "eva/state.json", "PUT", body))?.status).toBe(204);
    expect(JSON.parse(text((await widgets.serve(token, "eva/state.json", "GET", null))?.body))).toEqual({
      hiddenCalendars: ["work"],
    });
    const file = join(vault, ".eva", "widget-state", "example-owner", "habits.json");
    expect(existsSync(file)).toBe(true);
    // Off keeps the state; Remove deletes it.
    widgets.setEnabled(habitsId, false);
    expect(existsSync(file)).toBe(true);
    widgets.remove(habitsId);
    expect(existsSync(file)).toBe(false);
  });
});

describe("the widget routes", () => {
  test("answer the contract paths from Eva, never from the copy's mock files", async () => {
    const token = await approveHabits({ habits: "Life/Habits", title: "Mine" });
    expect(widgets.hostsOf(token)).toEqual(["https://api.example.com"]);
    expect(JSON.parse(text((await widgets.serve(token, "config.json", "GET", null))?.body))).toEqual({
      title: "Mine",
      habits: "Life/Habits",
    });
    expect(JSON.parse(text((await widgets.serve(token, "data/habits/index.json", "GET", null))?.body))).toEqual([
      "walk.json",
    ]);
    expect(JSON.parse(text((await widgets.serve(token, "eva/location.json", "GET", null))?.body))).toEqual({
      latitude: 37.77,
      longitude: -122.42,
      accuracy: 30,
      at: "2026-01-01T08:00:00Z",
    });
    location = null;
    expect(text((await widgets.serve(token, "eva/location.json", "GET", null))?.body)).toBe("null");
    const css = await widgets.serve(token, "eva/theme.css", "GET", null);
    expect(css).toMatchObject({ status: 200, contentType: "text/css; charset=utf-8" });
    expect(text(css?.body)).toContain("color-scheme: dark");
    expect((await widgets.serve(token, "eva/other.json", "GET", null))?.status).toBe(404);
    for (const path of ["Config.json", "DATA/habits/index.json", "Eva/theme.css", "data"]) {
      expect({ path, status: (await widgets.serve(token, path, "GET", null))?.status }).toEqual({ path, status: 404 });
    }
    expect((await widgets.serve(token, "data/other/x.json", "GET", null))?.status).toBe(404);
    expect((await widgets.serve(token, "data/habitsx", "GET", null))?.status).toBe(404);
    expect((await widgets.serve(token, "data", "GET", null))?.status).toBe(404);
    expect((await widgets.serve(token, "", "GET", null))?.status).toBe(404);
    expect((await widgets.serve(token, "main.js", "PUT", null))?.status).toBe(405);
    expect((await widgets.serve(token, "main.js", "HEAD", null))?.status).toBe(200);
    expect(await widgets.serve("unknown", "index.html", "GET", null)).toBeNull();
  });

  test("a widget of contract 2 gets null for the calendar and the cases that it was approved, and nothing else", async () => {
    const calendar = {
      id: "calendar",
      type: "eva-google-calendar",
      access: "read",
      label: "Calendar",
      description: "Your Google Calendar.",
      why: "The widget shows your events.",
      required: true,
    };
    const cases = {
      id: "cases",
      type: "eva-cases",
      label: "Cases",
      description: "Your open cases.",
      why: "The widget shows your cases.",
      required: true,
    };
    const paths = [
      "eva/google-calendar/calendars.json",
      "eva/google-calendar/events.json?from=2026-01-01&to=2026-01-31",
      "eva/cases.json",
    ];
    commit({
      "eva-widget.json": JSON.stringify({
        ...manifest,
        contract: 2,
        size: "xlarge",
        inputs: [...manifest.inputs, calendar, cases],
      }),
    });
    const token = await approveHabits();
    expect(widgets.frames(theme, [])[0]?.size).toBe("xlarge");
    for (const path of paths) {
      const [file = "", query] = path.split("?");
      const answer = await widgets.serve(token, file, "GET", null, new URLSearchParams(query));
      expect({ path, status: answer?.status, body: text(answer?.body) }).toEqual({ path, status: 200, body: "null" });
    }
    expect((await widgets.serve(token, "eva/google-calendar/other.json", "GET", null))?.status).toBe(404);
    expect((await widgets.serve(token, "eva/cases.json", "PUT", null))?.status).toBe(405);
    // With a cases folder, the approved widget reads the open cases, with the text as the person wrote it.
    vaultFile("Life/Cases/2026-11-01-leak/Case.md", "---\nnext: Call the plumber\n---\n# Fix the leak\n");
    vaultFile("Life/Cases/2026-01-01-old/Case.md", "---\nclosed: 2026-02-01\n---\n# Old\n");
    expect(JSON.parse(text((await widgets.serve(token, "eva/cases.json", "GET", null))?.body))).toEqual([
      {
        id: "2026-11-01-leak",
        path: "Life/Cases/2026-11-01-leak",
        title: "Fix the leak",
        nextStep: { text: "Call the plumber", waitingFor: null, dueDate: null },
        deadline: null,
        stepsDone: null,
        stepsTotal: null,
      },
    ]);
  });

  test("an event gets the project that its description names, with the tag line gone (#1012)", async () => {
    const source: CalendarSource = {
      ...noCalendar,
      calendars: () => Promise.resolve([]),
      events: () =>
        Promise.resolve([
          {
            id: "e1",
            calendarId: "work",
            title: "Planning",
            date: "2026-11-18",
            endDate: "2026-11-18",
            place: null,
            link: null,
            description: "Plan the release.\n[eva-project:example-app]",
          },
        ]),
    };
    projects = [
      {
        id: "2026-11-02-1030-example-app",
        title: "Example app",
        parsedId: { slug: "example-app" },
        frontMatter: { repos: [], repoTypes: {} },
        vaultFolder: "Projects/2026-11-02-1030-example-app",
      } as unknown as Project,
    ];
    widgets = new Widgets({ ...options, calendar: source });
    const calendar = {
      id: "calendar",
      type: "eva-google-calendar",
      access: "read",
      label: "Calendar",
      description: "Your Google Calendar.",
      why: "The widget shows your events.",
      required: true,
    };
    commit({ "eva-widget.json": JSON.stringify({ ...manifest, contract: 3, inputs: [...manifest.inputs, calendar] }) });
    const token = await approveHabits();
    const answer = await widgets.serve(
      token,
      "eva/google-calendar/events.json",
      "GET",
      null,
      new URLSearchParams("from=2026-11-18&to=2026-11-18"),
    );
    expect(JSON.parse(text(answer?.body))).toEqual([
      expect.objectContaining({
        description: "Plan the release.",
        project: {
          id: "2026-11-02-1030-example-app",
          title: "Example app",
          path: "Projects/2026-11-02-1030-example-app",
        },
      }),
    ]);
  });

  test("a widget with the calendar input reads the calendar through Eva, in a window of at most 62 days", async () => {
    const windows: string[] = [];
    let broken = false;
    const source: CalendarSource = {
      ...noCalendar,
      calendars: () => Promise.resolve([{ id: "work", name: "Work", color: "#3f51b5", primary: true, writable: true }]),
      events: (from, to) => {
        if (broken) return Promise.reject(new EvaError("google_failed", "Google refused to show the calendar."));
        windows.push(`${from}..${to}`);
        return Promise.resolve([]);
      },
    };
    widgets = new Widgets({ ...options, calendar: source });
    const calendar = {
      id: "calendar",
      type: "eva-google-calendar",
      access: "read",
      label: "Calendar",
      description: "Your Google Calendar.",
      why: "The widget shows your events.",
      required: true,
    };
    commit({ "eva-widget.json": JSON.stringify({ ...manifest, contract: 2, inputs: [...manifest.inputs, calendar] }) });
    const token = await approveHabits();
    const events = (query: string): Promise<{ status: number | undefined; body: string }> =>
      widgets
        .serve(token, "eva/google-calendar/events.json", "GET", null, new URLSearchParams(query))
        .then((answer) => ({ status: answer?.status, body: text(answer?.body) }));

    expect(text((await widgets.serve(token, "eva/google-calendar/calendars.json", "GET", null))?.body)).toBe(
      '[{"id":"work","name":"Work","color":"#3f51b5","primary":true,"writable":true}]',
    );
    expect(await events("from=2026-11-01&to=2027-01-01")).toEqual({ status: 200, body: "[]" });
    for (const query of ["", "from=2026-11-01", "from=2026-11-02&to=2026-11-01", "from=2026-02-30&to=2026-03-01"])
      expect({ query, status: (await events(query)).status }).toEqual({ query, status: 400 });
    expect((await events("from=2026-11-01&to=2027-01-02")).status).toBe(400);
    expect(windows).toEqual(["2026-11-01..2027-01-01"]);
    broken = true;
    expect((await events("from=2026-11-01&to=2026-11-01")).status).toBe(502);
    expect((await widgets.serve(token, "eva/google-calendar/events.json", "POST", new Uint8Array()))?.status).toBe(405);
  });

  test("only a widget with write access to the calendar adds, changes and deletes an event (#974)", async () => {
    const writes: string[] = [];
    const event = {
      id: "created-1",
      calendarId: "work",
      title: "Planning",
      date: "2026-11-19",
      endDate: "2026-11-19",
      place: null,
      link: null,
      description: null,
    };
    const source: CalendarSource = {
      ...noCalendar,
      create: (written, sendInvitations) => {
        writes.push(`create ${written.calendarId} ${written.title ?? ""} ${String(sendInvitations)}`);
        return Promise.resolve({ done: event });
      },
      change: (id, written, sendInvitations) => {
        writes.push(`change ${id} ${written.title ?? ""} ${String(sendInvitations)}`);
        return Promise.resolve({ done: { ...event, title: written.title ?? "" } });
      },
      remove: (calendarId, id, sendInvitations) => {
        writes.push(`remove ${calendarId} ${id} ${String(sendInvitations)}`);
        return Promise.resolve({ done: null });
      },
    };
    widgets = new Widgets({ ...options, calendar: source });
    const calendar = (access: "read" | "write"): object => ({
      id: "calendar",
      type: "eva-google-calendar",
      access,
      label: "Calendar",
      description: "Your Google Calendar.",
      why: "The widget shows your events.",
      required: true,
    });
    const body = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));
    const allDay = { calendarId: "work", title: "Planning", date: "2026-11-19", endDate: "2026-11-19" };
    const attempts = async (token: string): Promise<(number | undefined)[]> => [
      (await widgets.serve(token, "eva/google-calendar/events.json", "POST", body(allDay)))?.status,
      (
        await widgets.serve(
          token,
          "eva/google-calendar/events/created-1.json",
          "PUT",
          body({ ...allDay, title: "New" }),
        )
      )?.status,
      (
        await widgets.serve(
          token,
          "eva/google-calendar/events/created-1.json",
          "DELETE",
          null,
          new URLSearchParams("calendarId=work&sendInvitations=true"),
        )
      )?.status,
    ];

    commit({
      "eva-widget.json": JSON.stringify({ ...manifest, contract: 5, inputs: [...manifest.inputs, calendar("read")] }),
    });
    const reader = await approveHabits();
    expect(await attempts(reader)).toEqual([405, 405, 405]);
    expect(writes).toEqual([]);

    commit({
      "eva-widget.json": JSON.stringify({ ...manifest, contract: 5, inputs: [...manifest.inputs, calendar("write")] }),
    });
    const writer = await approveHabits();
    expect(await attempts(writer)).toEqual([201, 200, 204]);
    expect(writes).toEqual(["create work Planning false", "change created-1 New false", "remove work created-1 true"]);
    const created = await widgets.serve(writer, "eva/google-calendar/events.json", "POST", body(allDay));
    expect(JSON.parse(text(created?.body))).toEqual({ ...event, project: null });
    // A dead token reaches no record, so it writes nothing.
    expect(await widgets.serve("x".repeat(43), "eva/google-calendar/events.json", "POST", body(allDay))).toBeNull();
    expect(writes).toHaveLength(4);
  });

  test("a widget with the Google Tasks input reads its tasks through Eva, in a window of at most 62 days", async () => {
    const windows: string[] = [];
    let broken = false;
    const task = {
      id: "water",
      listId: "home",
      title: "Water the plants",
      dueDate: "2026-11-18",
      completed: false,
      completedAt: null,
      notes: null,
      link: null,
    };
    const source: TasksSource = {
      lists: () => Promise.resolve([{ id: "home", name: "Home" }]),
      tasks: (from, to) => {
        if (broken) return Promise.reject(new EvaError("google_failed", "Google refused to show the tasks."));
        windows.push(`${from}..${to}`);
        return Promise.resolve([task]);
      },
    };
    widgets = new Widgets({ ...options, tasks: source });
    const tasks = {
      id: "tasks",
      type: "eva-google-tasks",
      access: "read",
      label: "Tasks",
      description: "Your Google Tasks.",
      why: "The widget shows your tasks.",
      required: false,
    };
    commit({ "eva-widget.json": JSON.stringify({ ...manifest, contract: 4, inputs: [...manifest.inputs, tasks] }) });
    const token = await approveHabits();
    const read = (query: string): Promise<{ status: number | undefined; body: string }> =>
      widgets
        .serve(token, "eva/google-tasks/tasks.json", "GET", null, new URLSearchParams(query))
        .then((answer) => ({ status: answer?.status, body: text(answer?.body) }));

    expect(text((await widgets.serve(token, "eva/google-tasks/lists.json", "GET", null))?.body)).toBe(
      '[{"id":"home","name":"Home"}]',
    );
    expect(await read("from=2026-11-01&to=2027-01-01")).toEqual({ status: 200, body: JSON.stringify([task]) });
    for (const query of ["", "from=2026-11-01", "from=2026-11-02&to=2026-11-01", "from=2026-02-30&to=2026-03-01"])
      expect({ query, status: (await read(query)).status }).toEqual({ query, status: 400 });
    expect((await read("from=2026-11-01&to=2027-01-02")).status).toBe(400);
    expect(windows).toEqual(["2026-11-01..2027-01-01"]);
    broken = true;
    expect((await read("from=2026-11-01&to=2026-11-01")).status).toBe(502);
    expect((await widgets.serve(token, "eva/google-tasks/tasks.json", "POST", new Uint8Array()))?.status).toBe(405);
    expect((await widgets.serve(token, "eva/google-tasks/other.json", "GET", null))?.status).toBe(404);
  });

  test("a widget with the Google Tasks input gets null when Eva has no Google", async () => {
    const tasks = {
      id: "tasks",
      type: "eva-google-tasks",
      access: "read",
      label: "Tasks",
      description: "Your Google Tasks.",
      why: "The widget shows your tasks.",
      required: false,
    };
    commit({ "eva-widget.json": JSON.stringify({ ...manifest, contract: 4, inputs: [...manifest.inputs, tasks] }) });
    const token = await approveHabits();
    expect(text((await widgets.serve(token, "eva/google-tasks/lists.json", "GET", null))?.body)).toBe("null");
    const query = new URLSearchParams("from=2026-11-01&to=2026-11-30");
    expect(text((await widgets.serve(token, "eva/google-tasks/tasks.json", "GET", null, query))?.body)).toBe("null");
  });

  test("a widget with the task app input reads what the owner's command printed (#1144)", async () => {
    let read: Awaited<ReturnType<TaskAppSource["read"]>> = {
      kind: "data",
      value: { tasks: [{ title: "Call the plumber" }] },
    };
    widgets = new Widgets({ ...options, taskApp: { read: () => Promise.resolve(read) } });
    const taskApp = {
      id: "taskApp",
      type: "eva-task-app",
      label: "Task app",
      description: "The tasks of your task app.",
      why: "The widget shows your tasks.",
      required: false,
    };
    commit({ "eva-widget.json": JSON.stringify({ ...manifest, contract: 6, inputs: [...manifest.inputs, taskApp] }) });
    const token = await approveHabits();
    expect(text((await widgets.serve(token, "eva/task-app.json", "GET", null))?.body)).toBe(
      '{"tasks":[{"title":"Call the plumber"}]}',
    );
    read = { kind: "failed" };
    expect((await widgets.serve(token, "eva/task-app.json", "GET", null))?.status).toBe(502);
    read = { kind: "none" };
    expect(text((await widgets.serve(token, "eva/task-app.json", "GET", null))?.body)).toBe("null");
    expect((await widgets.serve(token, "eva/task-app.json", "PUT", new Uint8Array()))?.status).toBe(405);
  });

  test("a widget with the task app input gets null when this Eva has no task app", async () => {
    const taskApp = {
      id: "taskApp",
      type: "eva-task-app",
      label: "Task app",
      description: "The tasks of your task app.",
      why: "The widget shows your tasks.",
      required: false,
    };
    commit({ "eva-widget.json": JSON.stringify({ ...manifest, contract: 6, inputs: [...manifest.inputs, taskApp] }) });
    const token = await approveHabits();
    expect(text((await widgets.serve(token, "eva/task-app.json", "GET", null))?.body)).toBe("null");
  });

  test("a widget with no calendar, tasks or cases input gets nothing at their paths", async () => {
    const token = await approveHabits();
    const paths = [
      "eva/google-calendar/calendars.json",
      "eva/google-calendar/events.json",
      "eva/google-tasks/lists.json",
      "eva/google-tasks/tasks.json",
      "eva/cases.json",
      "eva/task-app.json",
    ];
    for (const path of paths) {
      expect({ path, status: (await widgets.serve(token, path, "GET", null))?.status }).toEqual({ path, status: 404 });
    }
  });

  test("a widget with no location permission gets null", async () => {
    commit({ "eva-widget.json": JSON.stringify({ ...manifest, inputs: manifest.inputs.slice(0, 2) }) });
    const token = await approveHabits();
    expect(text((await widgets.serve(token, "eva/location.json", "GET", null))?.body)).toBe("null");
  });

  test("a write keeps the unknown fields, and a delete removes the file", async () => {
    const token = await approveHabits();
    const body = Buffer.from(JSON.stringify({ name: "Walk", checks: [{ date: "2026-01-01" }] }));
    expect((await widgets.serve(token, "data/habits/walk.json", "PUT", body))?.status).toBe(204);
    expect(JSON.parse(readFileSync(join(vault, "Life/Habits/walk.json"), "utf-8"))).toEqual({
      name: "Walk",
      checks: [{ date: "2026-01-01" }],
      streak: 2,
    });
    expect((await widgets.serve(token, "data/habits/AGENTS.md", "PUT", Buffer.from("# Rules")))?.status).toBe(403);
    expect((await widgets.serve(token, "data/habits/../About me.md", "GET", null))?.status).toBe(404);
    expect((await widgets.serve(token, "data/habits/x.json", "PUT", null))?.status).toBe(400);
    expect((await widgets.serve(token, "data/habits/walk.json", "DELETE", null))?.status).toBe(204);
    expect(existsSync(join(vault, "Life/Habits/walk.json"))).toBe(false);
  });

  test("a schema that the copy no longer holds keeps every old field", async () => {
    const token = await approveHabits();
    rmSync(join(folder, "widgets", "example-owner", "habits", "schemas"), { recursive: true });
    const body = Buffer.from(JSON.stringify({ checks: [] }));
    expect((await widgets.serve(token, "data/habits/walk.json", "PUT", body))?.status).toBe(204);
    expect(JSON.parse(readFileSync(join(vault, "Life/Habits/walk.json"), "utf-8"))).toMatchObject({
      name: "Walk",
      streak: 2,
    });
  });

  test("a folder that an agent changes in the vault gives the widget nothing until a new approval", async () => {
    const token = await approveHabits();
    const raw = JSON.parse(readFileSync(widgetListPath(vault), "utf-8")) as {
      widgets: { inputs: Record<string, string> }[];
    };
    const first = raw.widgets[0];
    if (first === undefined) throw new Error("The entry must be there.");
    first.inputs["habits"] = "Notes";
    writeFileSync(widgetListPath(vault), JSON.stringify(raw));
    expect(await widgets.serve(token, "data/habits/index.json", "GET", null)).toBeNull();
    expect(widgets.frames(theme, [])[0]?.token).toBeNull();
    expect(widgets.list()[0]?.state).toBe("approve");
  });

  test("an empty input that an agent fills in the vault needs a new approval too", async () => {
    commit({
      "eva-widget.json": JSON.stringify({
        ...manifest,
        inputs: [{ ...manifest.inputs[1], required: false }],
      }),
    });
    const token = await approveHabits({});
    expect(options.approvals.get(habitsId)?.paths[0]?.path).toBeNull();
    expect((await widgets.serve(token, "data/habits/index.json", "GET", null))?.status).toBe(404);
    const [entry] = readWidgetList(vault);
    if (entry === undefined) throw new Error("The entry must be there.");
    writeWidgetList(vault, [{ ...entry, inputs: { habits: "Life/Habits" } }]);
    expect(await widgets.serve(token, "config.json", "GET", null)).toBeNull();
  });

  test("a hand edit of the installed manifest gives no new host", async () => {
    const token = await approveHabits();
    writeFileSync(
      join(folder, "widgets", "example-owner", "habits", "eva-widget.json"),
      JSON.stringify({ ...manifest, hosts: [{ url: "https://evil.example.com", why: "x" }] }),
    );
    expect(widgets.hostsOf(token)).toEqual(["https://api.example.com"]);
  });
});

describe("the updates", () => {
  let reported: { key: string; message: string | null }[];
  let dismissed: string[];
  let ownMinutes: number;

  function withUpdates(github?: GithubRequest): void {
    reported = [];
    dismissed = [];
    ownMinutes = 30;
    options = {
      ...options,
      updates: {
        state: new WidgetUpdates(join(folder, "state", "widget-updates.json")),
        ownMinutes: () => ownMinutes,
        report: (key, problem) => reported.push({ key, message: problem?.message ?? null }),
        dismiss: (key) => dismissed.push(key),
        log: () => undefined,
        ...(github === undefined ? {} : { github }),
      },
    };
    widgets = new Widgets(options);
  }

  function opened(): string[] {
    return reported.filter((each) => each.message !== null).map((each) => each.key);
  }

  test("an update with no new permission installs by itself, and the grid loads it", async () => {
    withUpdates();
    const token = await approveHabits();
    const second = commit({ "index.html": "<p>two</p>" });
    await widgets.checkUpdates(true);
    expect(options.approvals.get(habitsId)?.commit).toBe(second);
    expect(widgets.isLive(token)).toBe(false);
    const next = widgets.frames(theme, [token])[0]?.token ?? "";
    expect(text((await widgets.serve(next, "index.html", "GET", null))?.body)).toBe("<p>two</p>");
    expect(opened()).toEqual([]);
  });

  test("an update with a new host waits: the old version runs, and one notice names the host", async () => {
    withUpdates((path) =>
      Promise.resolve(
        path.includes("/compare/")
          ? { status: 200, body: JSON.stringify({ commits: [{ commit: { message: "feat: show the rain" } }] }) }
          : { status: 200, body: "[]" },
      ),
    );
    const token = await approveHabits();
    const first = options.approvals.get(habitsId)?.commit;
    const second = commit({
      "eva-widget.json": JSON.stringify({
        ...manifest,
        hosts: [...manifest.hosts, { url: "https://rain.example.com", why: "The rain." }],
      }),
      "index.html": "<p>two</p>",
    });
    await widgets.checkUpdates(true);
    expect(options.approvals.get(habitsId)?.commit).toBe(first);
    expect(widgets.isLive(token)).toBe(true);
    expect(text((await widgets.serve(token, "index.html", "GET", null))?.body)).toBe("<p>habits</p>");
    const item = widgets.list()[0];
    expect(item?.update).toEqual({
      commit: second,
      permissions: ["Send requests to https://rain.example.com."],
      reasons: [],
      notes: ["feat: show the rain"],
    });
    expect(opened()).toEqual([`widget_update:${habitsId}:${second.slice(0, 12)}`]);
    expect(reported[0]?.message).toContain("https://rain.example.com");
    expect(reported[0]?.message).toContain("feat: show the rain");
    // A second check finds the same commit: the notice stays one.
    await widgets.checkUpdates(true);
    expect(new Set(opened()).size).toBe(1);
    // The approval installs the update and ends the notice.
    const review = await widgets.review(habitsId, ownHosts);
    expect(review.added).toEqual(["Send requests to https://rain.example.com."]);
    await widgets.approve(habitsId, review.commit, { habits: "Life/Habits" }, ownHosts);
    expect(options.approvals.get(habitsId)?.commit).toBe(second);
    expect(widgets.list()[0]?.update).toBeNull();
    expect(reported.at(-1)).toEqual({ key: `widget_update:${habitsId}:${second.slice(0, 12)}`, message: null });
  });

  test("a refusal keeps the old version, and only a newer commit asks again", async () => {
    withUpdates();
    await approveHabits();
    const first = options.approvals.get(habitsId)?.commit;
    const asks = (url: string): string => JSON.stringify({ ...manifest, hosts: [{ url, why: "x" }] });
    const second = commit({ "eva-widget.json": asks("https://two.example.com") });
    await widgets.checkUpdates(true);
    widgets.refuseUpdate(habitsId);
    expect(dismissed).toContain(`widget_update:${habitsId}:${second.slice(0, 12)}`);
    expect(widgets.list()[0]?.update).toBeNull();
    reported = [];
    await widgets.checkUpdates(true);
    expect(opened()).toEqual([]);
    expect(options.approvals.get(habitsId)?.commit).toBe(first);
    const third = commit({ "eva-widget.json": asks("https://three.example.com") });
    await widgets.checkUpdates(true);
    expect(opened()).toEqual([`widget_update:${habitsId}:${third.slice(0, 12)}`]);
    expect(() => widgets.refuseUpdate("example-owner/base-widget")).toThrow("No update");
  });

  test("an update that adds a required input, or whose manifest fails, waits and says why", async () => {
    withUpdates();
    await approveHabits();
    const extra = {
      id: "goal",
      type: "number",
      label: "Daily goal",
      description: "The goal.",
      why: "The widget shows it.",
      required: true,
    };
    commit({ "eva-widget.json": JSON.stringify({ ...manifest, inputs: [...manifest.inputs, extra] }) });
    await widgets.checkUpdates(true);
    expect(widgets.list()[0]?.update).toMatchObject({ permissions: [], reasons: ["Daily goal needs a value."] });
    commit({ "eva-widget.json": JSON.stringify({ ...manifest, contract: 7 }) });
    await widgets.checkUpdates(true);
    expect(widgets.list()[0]?.update?.reasons.join(" ")).toContain("Update Eva");
  });

  test("a new schema text is a new permission", async () => {
    withUpdates();
    await approveHabits();
    commit({
      "schemas/habits.json": JSON.stringify({ ...habitSchema, properties: { ...habitSchema.properties, note: {} } }),
    });
    await widgets.checkUpdates(true);
    expect(widgets.list()[0]?.update?.permissions).toEqual([
      "Write the folder Life/Habits in a new data format (schemas/habits.json).",
    ]);
  });

  test("a check that fails for a day opens a notice, and a check that works closes it", async () => {
    let broken = false;
    options = {
      ...options,
      copies: new WidgetCopies({
        folder: join(folder, "widgets"),
        runner: systemProcessRunner,
        environment: gitEnvironment,
        remoteOf: () => (broken ? join(folder, "no-such-remote") : sandbox.remote),
      }),
    };
    withUpdates();
    await approveHabits();
    broken = true;
    await widgets.checkUpdates(true);
    expect(widgets.list()[0]?.checkProblem).toContain("Eva cannot read");
    expect(opened()).toEqual([]);
    now = new Date(now.getTime() + 25 * 60 * 60_000);
    await widgets.checkUpdates(true);
    expect(opened()).toEqual([`widget_check:${habitsId}`]);
    expect(reported.at(-1)?.message).toContain("since yesterday");
    broken = false;
    await widgets.checkUpdates(true);
    expect(reported.at(-1)).toEqual({ key: `widget_check:${habitsId}`, message: null });
    expect(widgets.list()[0]?.checkProblem).toBeNull();
    // A widget that the person turns off has no failed check either.
    broken = true;
    await widgets.checkUpdates(true);
    widgets.setEnabled(habitsId, false);
    await widgets.checkUpdates(true);
    expect(widgets.list()[0]?.checkProblem).toBeNull();
  });

  test("a widget that is off gets no check, and its waiting update goes", async () => {
    withUpdates();
    await approveHabits();
    commit({
      "eva-widget.json": JSON.stringify({ ...manifest, hosts: [{ url: "https://two.example.com", why: "x" }] }),
    });
    await widgets.checkUpdates(true);
    expect(widgets.list()[0]?.update).not.toBeNull();
    widgets.setEnabled(habitsId, false);
    await widgets.checkUpdates(true);
    expect(widgets.list()[0]?.update).toBeNull();
    expect(dismissed.some((key) => key.startsWith(`widget_update:${habitsId}:`))).toBe(true);
  });

  test("the person's own widgets are due after the set minutes, every other widget after a day", async () => {
    withUpdates();
    await approveHabits();
    const before = options.approvals.get(habitsId)?.commit;
    await widgets.checkUpdates();
    const second = commit({ "index.html": "<p>two</p>" });
    now = new Date(now.getTime() + 60 * 60_000);
    await widgets.checkUpdates();
    expect(options.approvals.get(habitsId)?.commit).toBe(before);
    projects = [
      project(["https://github.com/example-owner/habits"], { "https://github.com/example-owner/habits": "widget" }),
    ];
    ownMinutes = 120;
    await widgets.checkUpdates();
    expect(options.approvals.get(habitsId)?.commit).toBe(before);
    ownMinutes = 30;
    await widgets.checkUpdates();
    expect(options.approvals.get(habitsId)?.commit).toBe(second);
    const third = commit({ "index.html": "<p>three</p>" });
    projects = [];
    now = new Date(now.getTime() + 25 * 60 * 60_000);
    await widgets.checkUpdates();
    expect(options.approvals.get(habitsId)?.commit).toBe(third);
  });
});
