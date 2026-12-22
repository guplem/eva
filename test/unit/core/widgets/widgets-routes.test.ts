import { beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Project } from "../../../../src/core/projects/project-catalog.ts";
import type { LastLocation } from "../../../../src/core/vault/about-me.ts";
import { readWidgetList, widgetListPath, writeWidgetList } from "../../../../src/core/widgets/widget-list.ts";
import { Widgets, type WidgetsOptions } from "../../../../src/core/widgets/widgets.ts";
import { EvaError } from "../../../../src/shared/errors.ts";
import { noCalendar, type CalendarSource } from "../../../../src/core/google/google-calendar.ts";
import type { TasksSource } from "../../../../src/core/google/google-tasks.ts";
import { gitHookTimeoutMs } from "../../../support/git-sandbox.ts";
import {
  habitsId,
  theme,
  manifest,
  commit,
  vaultFile,
  text,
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

  test("a widget with the task app input gets null, and no write, since Things inside Eva replaced the task app (#1420)", async () => {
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
    expect((await widgets.serve(token, "eva/task-app.json", "PUT", new Uint8Array()))?.status).toBe(405);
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
