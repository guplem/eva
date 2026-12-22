import { beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Project } from "../../../../src/core/projects/project-catalog.ts";
import type { LastLocation } from "../../../../src/core/vault/about-me.ts";
import { WidgetCopies } from "../../../../src/core/widgets/widget-copies.ts";
import { readWidgetList, writeWidgetList } from "../../../../src/core/widgets/widget-list.ts";
import { Widgets, type WidgetsOptions } from "../../../../src/core/widgets/widgets.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { gitEnvironment, gitHookTimeoutMs } from "../../../support/git-sandbox.ts";
import {
  habitsId,
  ownHosts,
  theme,
  manifest,
  commit,
  text,
  project,
  approveHabits,
  folder,
  vault,
  createWidgetsOptions,
  useWidgetsFolders,
} from "./widgets-support.ts";

let now: Date;
let location: LastLocation | null;
let projects: Project[];
let options: WidgetsOptions;
let widgets: Widgets;

useWidgetsFolders({ now: () => now, location: () => location, projects: () => projects, widgets: () => widgets });
beforeEach(() => {
  now = new Date("2026-01-01T09:00:00Z");
  location = { latitude: 37.77, longitude: -122.42, accuracy: 30, at: "2026-01-01T08:00:00Z", source: "web" };
  projects = [];
  options = createWidgetsOptions();
  widgets = new Widgets(options);
  widgets.add("https://github.com/Example-Owner/Habits");
}, gitHookTimeoutMs);

async function failure(work: () => unknown): Promise<unknown> {
  try {
    await work();
  } catch (error) {
    return error;
  }
  throw new Error("The call was expected to fail.");
}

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
