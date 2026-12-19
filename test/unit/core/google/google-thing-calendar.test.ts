import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { googleScopes } from "../../../../src/core/google/google-scopes.ts";
import {
  GoogleThingCalendar,
  type GoogleThingCalendarInputs,
} from "../../../../src/core/google/google-thing-calendar.ts";
import { defaultConfig } from "../../../../src/core/settings/home.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { fakeGoogle, type FakeGoogle } from "../../../support/fake-google.ts";

const client = {
  clientId: "123456789012-clientid.apps.googleusercontent.com",
  clientSecret: "GOCSPX-client-secret-value",
};
const config = {
  ...defaultConfig.google,
  email: "person@example.com",
  services: ["calendar" as const],
  access: { ...defaultConfig.google.access, calendar: "full" as const },
};
const data = {
  title: "Dentist",
  startAt: "2026-12-21T10:00:00+01:00",
  endAt: "2026-12-21T14:00:00+01:00",
  timeZone: "Europe/Madrid",
  description: "Eva made this event from the Thing Life/Things/Dentist.thing.md.",
  thingId: "id-1",
};

let folder: string;
let google: FakeGoogle;
let inputs: GoogleThingCalendarInputs;
let calendar: GoogleThingCalendar;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-google-thing-calendar-"));
  google = fakeGoogle();
  google.grantedScope = googleScopes(config).join(" ");
  inputs = { config, client, credentialsFolder: folder, baseUrl: google.url };
  calendar = new GoogleThingCalendar({ inputs: () => inputs, now: () => new Date("2026-12-20T09:00:00Z") });
  writeFileSync(
    join(folder, "person@example.com.json"),
    JSON.stringify({
      token: null,
      refresh_token: "the-refresh-token",
      token_uri: "https://oauth2.googleapis.com/token",
      client_id: client.clientId,
      client_secret: client.clientSecret,
      scopes: googleScopes(config),
      expiry: null,
    }),
  );
});

afterEach(() => {
  google.stop();
  rmSync(folder, { recursive: true, force: true });
});

describe("access", () => {
  test("is ready with Calendar on at Read and change, and a login", async () => {
    expect(await calendar.access()).toBe("ready");
    expect(calendar.account()).toBe("person@example.com");
  });

  test("names what is missing", async () => {
    inputs = { ...inputs, config: { ...config, services: [] } };
    expect(await calendar.access()).toBe("calendarOff");
    inputs = { ...inputs, config: { ...config, access: { ...config.access, calendar: "readonly" } } };
    expect(await calendar.access()).toBe("readOnly");
    inputs = { ...inputs, config, credentialsFolder: join(folder, "none") };
    expect(await calendar.access()).toBe("logIn");
  });

  test("asks Google for a token once for many calls", async () => {
    const id = await calendar.createCalendar("Eva", "Europe/Madrid");
    await calendar.events(id);
    await calendar.calendarExists(id);
    expect(google.tokenRequests).toHaveLength(1);
  });
});

describe("the calendar", () => {
  test("is created with its name and time zone, and found by its ID", async () => {
    const id = await calendar.createCalendar("Eva", "Europe/Madrid");
    expect(google.createdCalendars).toEqual([{ summary: "Eva", timeZone: "Europe/Madrid" }]);
    expect(await calendar.calendarExists(id)).toBe(true);
    google.calendarEvents.delete(id);
    expect(await calendar.calendarExists(id)).toBe(false);
  });
});

describe("the events", () => {
  test("an event gets a popup at its start, the Thing's id, and no email", async () => {
    const id = await calendar.createCalendar("Eva", "Europe/Madrid");
    const created = await calendar.createEvent(id, data);
    expect(created).toEqual({
      id: created.id,
      etag: created.etag,
      title: "Dentist",
      start: { at: data.startAt },
      end: { at: data.endAt },
      thingId: "id-1",
    });
    const write = google.calendarWrites[0];
    expect(write?.query.get("sendUpdates")).toBe("none");
    expect(write?.body).toMatchObject({
      reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 0 }] },
      extendedProperties: { private: { evaThing: "id-1" } },
    });
    expect(await calendar.event(id, created.id)).toEqual(created);
    expect(await calendar.events(id)).toEqual([created]);
  });

  test("a change gets a new etag, and an all-day event becomes a timed one", async () => {
    const id = await calendar.createCalendar("Eva", "Europe/Madrid");
    google.calendarEvents.set(id, [
      { id: "e1", etag: '"a"', summary: "Old", start: { date: "2026-12-21" }, end: { date: "2026-12-22" } },
    ]);
    expect((await calendar.event(id, "e1"))?.start).toEqual({ day: "2026-12-21" });
    const changed = await calendar.changeEvent(id, "e1", data);
    expect(changed?.etag).not.toBe('"a"');
    expect(changed?.start).toEqual({ at: data.startAt });
    expect(await calendar.changeEvent(id, "gone", data)).toBeNull();
  });

  test("a gone or cancelled event reads as none, and its delete works", async () => {
    const id = await calendar.createCalendar("Eva", "Europe/Madrid");
    google.calendarEvents.set(id, [
      { id: "e1", etag: '"a"', status: "cancelled", start: { date: "2026-12-21" }, end: { date: "2026-12-22" } },
    ]);
    expect(await calendar.event(id, "e1")).toBeNull();
    expect(await calendar.event(id, "e2")).toBeNull();
    expect(await calendar.events(id)).toEqual([]);
    await calendar.deleteEvent(id, "e2");
  });

  test("a refusal of Google throws google_failed with the status only", async () => {
    const id = await calendar.createCalendar("Eva", "Europe/Madrid");
    google.calendarWriteStatus = { status: 403, reason: "forbidden", message: "private text" };
    let caught: unknown = null;
    await calendar.createEvent(id, data).catch((error: unknown) => (caught = error));
    expect(isEvaError(caught, "google_failed")).toBe(true);
    expect((caught as Error).message).toBe("Google refused to change Eva's calendar (HTTP 403).");
  });

  test("no login throws google_failed", async () => {
    inputs = { ...inputs, credentialsFolder: join(folder, "none") };
    let caught: unknown = null;
    await calendar.events("x").catch((error: unknown) => (caught = error));
    expect(isEvaError(caught, "google_failed")).toBe(true);
  });

  test("a lost network throws google_failed", async () => {
    const id = await calendar.createCalendar("Eva", "Europe/Madrid");
    google.calendarWriteDropped = true;
    let caught: unknown = null;
    await calendar.createEvent(id, data).catch((error: unknown) => (caught = error));
    expect(isEvaError(caught, "google_failed")).toBe(true);
  });
});
