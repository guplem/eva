/** The calendar events of the narrow Things, through Eva and a fake Google (#1414). */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Alert } from "../../../src/core/alerts/alert-center.ts";
import type { Eva } from "../../../src/core/eva.ts";
import { googleCredentialsFolder } from "../../../src/core/google/google-login.ts";
import { googleScopes } from "../../../src/core/google/google-scopes.ts";
import { defaultConfig, homePaths } from "../../../src/core/settings/home.ts";
import { FakeEngine } from "../../support/fake-engine.ts";
import { fakeGoogle, type FakeGoogle } from "../../support/fake-google.ts";
import { home, sandbox, setClock, start, useEvaTestbed, vault } from "../../support/eva-testbed.ts";

let fake: FakeGoogle;
let started: Eva | null = null;

// Before the hook of the testbed, which removes the home of the test: Bun runs the hooks in this order.
afterEach(async () => {
  // A change syncs its event in the background. The syncs run one by one, so this pass ends after the last one.
  await started?.thingCalendar.pass();
  started = null;
  fake.stop();
});

useEvaTestbed();

const client = {
  googleOauthClientId: "123456789012-clientid.apps.googleusercontent.com",
  googleOauthClientSecret: "GOCSPX-client-secret-value",
};
const google = {
  ...defaultConfig.google,
  email: "person@example.com",
  services: ["calendar" as const],
  access: { ...defaultConfig.google.access, calendar: "full" as const },
};
const dentist = "---\nid: dentist\nstartDate: 2026-10-15T10:00:00+02:00\nfinishDate: 2026-10-15T14:00:00+02:00\n---\n";

beforeEach(() => {
  fake = fakeGoogle();
  fake.grantedScope = googleScopes(google).join(" ");
  sandbox.write(vault, ".eva/hub.json", JSON.stringify({ machine: "example-pc", since: "" }));
  sandbox.write(vault, "Life/Things/Dentist.thing.md", dentist);
});

function startWithGoogle(config: typeof defaultConfig.google = google): Eva {
  const folder = googleCredentialsFolder(homePaths(home));
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "person@example.com.json"),
    JSON.stringify({
      token: null,
      refresh_token: "the-refresh-token",
      token_uri: "https://oauth2.googleapis.com/token",
      client_id: client.googleOauthClientId,
      client_secret: client.googleOauthClientSecret,
      scopes: googleScopes(config),
      expiry: null,
    }),
  );
  started = start(
    new FakeEngine(),
    { machineName: "example-pc", google: config },
    { secrets: { claudeOauthToken: "oauth-token-value-for-tests", ...client }, googleBaseUrl: fake.url },
  );
  return started;
}

function collect(instance: Eva): Alert[] {
  const alerts: Alert[] = [];
  instance.problems.onAlert((alert) => {
    alerts.push(alert);
  });
  return alerts;
}

const events = (): Record<string, unknown>[] => [...fake.calendarEvents.values()].flat() as Record<string, unknown>[];

describe("on the hub", () => {
  test("a pass gives a narrow Thing an event in Eva's calendar", async () => {
    const instance = startWithGoogle();
    await instance.thingCalendar.pass();
    expect(fake.createdCalendars).toEqual([{ summary: "Eva", timeZone: "Europe/Madrid" }]);
    expect(events().map((event) => event["summary"])).toEqual(["Dentist"]);
    expect(readFileSync(join(vault, "Life/Things/Dentist.thing.md"), "utf-8")).toContain("calendar:\n  eventId:");
  });

  test("an edited event moves the Thing, with one notice and no question (#1438)", async () => {
    const instance = startWithGoogle();
    const alerts = collect(instance);
    await instance.thingCalendar.pass();
    const [event] = events();
    if (event === undefined) throw new Error("No event.");
    Object.assign(event, { start: { dateTime: "2026-10-15T11:00:00+02:00" }, etag: '"edited"' });
    await instance.thingCalendar.pass();
    expect(alerts.map((alert) => [alert.key, alert.level])).toEqual([["thing_calendar_change:dentist", "news"]]);
    expect(readFileSync(join(vault, "Life/Things/Dentist.thing.md"), "utf-8")).toContain("2026-10-15T11:00:00+02:00");
  });

  test("a deleted event asks, and the answer creates it again", async () => {
    const instance = startWithGoogle();
    const alerts = collect(instance);
    await instance.thingCalendar.pass();
    for (const list of fake.calendarEvents.values()) list.length = 0;
    await instance.thingCalendar.pass();
    expect(alerts.map((alert) => alert.key)).toEqual(["thing_calendar:dentist"]);
    expect(instance.status().problemDetails.map((problem) => problem.key)).toContain("thing_calendar:dentist");
    await instance.thingCalendar.answer("dentist", "restore");
    expect(events().map((created) => created["summary"])).toEqual(["Dentist"]);
    expect(instance.status().problemDetails.map((problem) => problem.key)).not.toContain("thing_calendar:dentist");
  });
});

test("a satellite writes no event", async () => {
  sandbox.write(vault, ".eva/hub.json", JSON.stringify({ machine: "other-pc", since: "" }));
  const instance = startWithGoogle();
  await instance.thingCalendar.pass();
  expect(events()).toEqual([]);
});

test("with a calendar that Eva may only read, she tells once and alerts at the start herself", async () => {
  const instance = startWithGoogle({ ...google, access: { ...google.access, calendar: "readonly" } });
  const alerts = collect(instance);
  await instance.thingCalendar.pass();
  await instance.thingCalendar.pass();
  expect(alerts.filter((alert) => alert.key === "things_calendar_off")).toHaveLength(1);
  setClock(new Date("2026-10-15T08:00:30Z"));
  await instance.backgroundTick();
  expect(alerts.at(-1)).toMatchObject({ key: "thing_start:dentist", level: "news", message: '"Dentist" starts now.' });
  expect(events()).toEqual([]);
});

async function until(condition: () => boolean): Promise<void> {
  for (let tries = 0; tries < 200 && !condition(); tries += 1) await Bun.sleep(10);
}

describe("a change that another process reports (#1426)", () => {
  const call = "---\nid: call\nstartDate: 2026-10-16T10:00:00+02:00\nfinishDate: 2026-10-16T11:00:00+02:00\n---\n";

  test("gets its calendar event at once, and each page hears of it", async () => {
    const instance = startWithGoogle();
    await instance.thingCalendar.pass();
    const heard: unknown[] = [];
    instance.things.onChanged((event) => heard.push(event));
    // `eva things` writes the file in its own process, then tells Eva.
    sandbox.write(vault, "Life/Things/Call.thing.md", call);
    instance.things.reportChanged({ paths: ["Life/Things/Call.thing.md"] });
    await until(() => heard.length > 0);
    await until(() => events().length === 2);
    // Eva writes the id of the event to the file after Google has the event.
    const written = (): string => readFileSync(join(vault, "Life/Things/Call.thing.md"), "utf8");
    await until(() => written().includes("eventId: "));
    expect(written()).toContain("eventId: ");
    expect(events().map((event) => event["summary"])).toEqual(["Dentist", "Call"]);
    expect(heard).toEqual([{ kind: "things_changed" }]);
  });

  test("an unknown path changes nothing, and does not stop the path after it", async () => {
    const instance = startWithGoogle();
    const heard: unknown[] = [];
    instance.things.onChanged((event) => heard.push(event));
    // Eva takes the paths in order, so the event of the last one shows that she passed the others.
    instance.things.reportChanged({
      paths: ["../outside.thing.md", "Life/Things/Gone.thing.md", "Life/Things/Dentist.thing.md"],
    });
    const dentist = (): string => readFileSync(join(vault, "Life/Things/Dentist.thing.md"), "utf8");
    await until(() => dentist().includes("eventId: "));
    expect(events().map((event) => event["summary"])).toEqual(["Dentist"]);
    expect(heard).toEqual([{ kind: "things_changed" }]);
  });

  // The tests of `ThingCalendarKeeper` check that a satellite writes no event for a report.
  test("the pages of a satellite hear of the change too", async () => {
    sandbox.write(vault, ".eva/hub.json", JSON.stringify({ machine: "other-pc", since: "" }));
    const instance = startWithGoogle();
    const heard: unknown[] = [];
    instance.things.onChanged((event) => heard.push(event));
    sandbox.write(vault, "Life/Things/Call.thing.md", call);
    instance.things.reportChanged({ paths: ["Life/Things/Call.thing.md"] });
    await until(() => heard.length > 0);
    expect(heard).toEqual([{ kind: "things_changed" }]);
  });

  test("a change through Eva herself reaches the pages too", async () => {
    const instance = startWithGoogle();
    const heard: unknown[] = [];
    instance.things.onChanged((event) => heard.push(event));
    await instance.things.change({ action: "create", name: "Paint", folder: "Life/Things", form: {} });
    await until(() => heard.length > 0);
    // One change sends one event, also when it writes more than one file.
    expect(heard).toEqual([{ kind: "things_changed" }]);
    heard.length = 0;
    await instance.things.changeSession({ action: "start", until: "23:59", unmetNeeds: [] });
    await until(() => heard.length > 0);
    expect(heard).toEqual([{ kind: "things_changed" }]);
  });
});
