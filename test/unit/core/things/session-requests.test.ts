import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Dependency } from "../../../../src/core/things/engine/thing.ts";
import { duration } from "../../../../src/core/things/engine/zoned-date.ts";
import {
  applySessionChange,
  redactSessionCard,
  sessionCard,
  untilLength,
} from "../../../../src/core/things/session-requests.ts";
import { ThingsService } from "../../../../src/core/things/things-service.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";

const zone = "Europe/Madrid";
const project = "Projects/2026-01-01-1000-example-app";
let vault: string;
let now: Date;
let ids: number;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-session-requests-"));
  // 10:00 in Madrid.
  now = new Date("2026-12-20T09:00:00Z");
  ids = 0;
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function service(): ThingsService {
  return new ThingsService({
    vaultPath: vault,
    owner: "person",
    clock: { now: () => now },
    timeZone: () => zone,
    newId: () => `id-${String(++ids)}`,
  });
}

const keep = (text: string): string => text;
const sessionText = (): string => readFileSync(join(vault, "Life/Things/Session.md"), "utf-8");

function invalid(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (isEvaError(error, "thing_invalid")) return error.message;
    throw error;
  }
  throw new Error("No error");
}

describe("untilLength", () => {
  test("is the time to the next moment of that wall-clock time in the zone", () => {
    const things = service();
    expect(untilLength(things, "11:30")).toBe(duration({ minutes: 90 }));
    // A time that has passed today is tomorrow, as the original's time picker does.
    expect(untilLength(things, "09:00")).toBe(duration({ hours: 23 }));
    expect(untilLength(things, "10:00")).toBe(duration({ hours: 24 }));
  });

  test("counts the next calendar day on the nights of a clock change", () => {
    const things = service();
    const minutesTo = (iso: string): number => (Date.parse(iso) - now.getTime()) / 60_000;
    // 23:30 the night before summer time starts in Madrid.
    now = new Date("2026-03-28T22:30:00Z");
    expect(untilLength(things, "00:15")).toBe(duration({ minutes: minutesTo("2026-03-28T23:15:00Z") }));
    expect(untilLength(things, "23:00")).toBe(duration({ minutes: minutesTo("2026-03-29T21:00:00Z") }));
    // 00:30 on the day that summer time ends.
    now = new Date("2026-10-24T22:30:00Z");
    expect(untilLength(things, "00:15")).toBe(duration({ minutes: minutesTo("2026-10-25T23:15:00Z") }));
  });
  test("refuses a text that is no time of day", () => {
    const things = service();
    expect(invalid(() => untilLength(things, "25:00"))).toContain("time");
    expect(invalid(() => untilLength(things, "soon"))).toContain("time");
  });
});

describe("sessionCard", () => {
  test("reads the files once, so it is quick and shows one moment", () => {
    let reads = 0;
    const things = new ThingsService({
      vaultPath: vault,
      owner: "person",
      clock: { now: () => now },
      // Each read of the files asks for the zone once.
      timeZone: () => {
        reads += 1;
        return zone;
      },
      newId: () => `id-${String(++ids)}`,
    });
    things.create({ name: "Water the plants", folder: project });
    things.startSession(duration({ minutes: 90 }));
    reads = 0;
    expect(sessionCard(things).active?.name).toBe("Water the plants");
    expect(reads).toBe(1);
    // The next card reads the files again.
    things.create({ name: "Call the bank", folder: project });
    expect(sessionCard(things).next.thing?.name).toBe("Call the bank");
  });

  test("with no session, it says so, and offers the end of the last session as the default", () => {
    const things = service();
    things.create({ name: "Water the plants", folder: project });
    const card = sessionCard(things);
    expect(card.running).toBe(false);
    expect(card.remainingMinutes).toBe(0);
    expect(card.active).toBeNull();
    expect(card.next.reason).toBe("noSessionTime");
    // No session yet: one hour from now.
    expect(card.suggestedUntil).toBe("11:00");
    expect(card.folders).toEqual([project]);
  });

  test("shows the active Thing, the time left, the end, the next Thing and the ready list", () => {
    const things = service();
    things.create({ name: "Water the plants", folder: project, fields: { importance: 1 } });
    things.create({ name: "Call the bank", folder: project });
    things.create({ name: "Read a book", folder: project });
    things.startSession(duration({ minutes: 90 }));
    now = new Date("2026-12-20T09:10:00Z");
    const card = sessionCard(things);
    expect(card.running).toBe(true);
    expect(card.remainingMinutes).toBe(80);
    expect(card.endsAt).toBe("2026-12-20T11:30:00+01:00");
    expect(card.active?.name).toBe("Water the plants");
    expect(card.activeSince).toBe("2026-12-20T10:00:00+01:00");
    expect(card.next.reason).toBe("picked");
    expect(card.next.thing).not.toBeNull();
    expect(card.next.thing?.name).not.toBe("Water the plants");
    expect([card.next.thing?.name, ...card.ready.map((thing) => thing.name)].sort()).toEqual([
      "Call the bank",
      "Read a book",
    ]);
    expect(card.readyTotal).toBe(1);
    expect(card.suggestedUntil).toBe("11:40");
  });

  test("the ready list leaves out the next Thing and a Thing that waits for another one", () => {
    const things = service();
    const first = things.create({ name: "Write the notes", folder: project, fields: { importance: 1 } });
    things.create({ name: "Call the bank", folder: project });
    things.create({ name: "Read a book", folder: project, fields: { importance: 0 } });
    const notes = things.withStoredId(first.path).thing.id ?? "";
    things.create({
      name: "Publish",
      folder: project,
      fields: { dependencies: [Dependency.ofThing(things.get(notes).thing, "temporallyFinished", null)] },
    });
    things.startSession(duration({ hours: 2 }));
    const card = sessionCard(things);
    expect(card.active?.name).toBe("Write the notes");
    expect(card.next.thing?.name).toBe("Call the bank");
    expect(card.ready.map((thing) => thing.name)).toEqual(["Read a book"]);
    expect(card.readyTotal).toBe(1);
  });

  test("the active Thing never reads as too long for the session, but the ready list does (#1452)", () => {
    const things = service();
    things.create({ name: "Long", folder: project, fields: { durationMin: duration({ minutes: 50 }) } });
    things.create({ name: "Longer", folder: project, fields: { durationMin: duration({ minutes: 55 }) } });
    things.startSession(duration({ hours: 1 }));
    things.setActive(things.list().things.find((entry) => entry.thing.name === "Long")?.path ?? null);
    now = new Date(now.getTime() + 30 * 60_000);
    const card = sessionCard(things);
    expect(card.active?.name).toBe("Long");
    expect(card.active?.blockReason).toBeNull();
    expect(card.ready.map((thing) => thing.name)).toEqual([]);
  });

  test("names the Things that only an unmet Need holds back", () => {
    const things = service();
    things.create({ name: "Walk", folder: project, fields: { needs: ["No rain"] } });
    things.setUnmetNeeds(["No rain"]);
    things.startSession(duration({ hours: 1 }));
    const card = sessionCard(things);
    expect(card.active).toBeNull();
    expect(card.next.reason).toBe("nothingToDo");
    expect(card.next.heldBack.map((thing) => thing.name)).toEqual(["Walk"]);
    expect(card.unmetNeeds).toEqual(["No rain"]);
    expect(card.needs.map((need) => need.name)).toEqual(["No rain"]);
  });

  test("the redacted card hides a secret in each text", () => {
    const things = service();
    things.create({ name: "Use token-123", folder: project, fields: { needs: ["token-123 room"] } });
    things.startSession(duration({ hours: 1 }));
    const redact = (text: string): string => text.replaceAll("token-123", "[hidden]");
    const card = redactSessionCard(sessionCard(things), redact);
    expect(card.active?.name).toBe("Use [hidden]");
    expect(card.needs.map((need) => need.name)).toEqual(["[hidden] room"]);
    expect(card.unmetNeeds).toEqual([]);
  });
});

describe("applySessionChange", () => {
  test("a start sets the Needs that are not met and the settings, then picks one Thing", () => {
    const things = service();
    things.saveNeed("At home", "");
    things.create({ name: "Walk", folder: project, fields: { needs: ["No rain"] } });
    things.create({ name: "Tidy up", folder: project, fields: { needs: ["At home"] } });
    const card = applySessionChange(
      things,
      { action: "start", until: "11:00", unmetNeeds: ["No rain"], settings: { minimumImportance: 0 } },
      keep,
    );
    expect(card.running).toBe(true);
    expect(card.remainingMinutes).toBe(60);
    expect(card.active?.name).toBe("Tidy up");
    expect(card.unmetNeeds).toEqual(["No rain"]);
    expect(sessionText()).toContain("sessionDuration: 1h");
  });

  test("a change of the end keeps the active Thing", () => {
    const things = service();
    things.create({ name: "Walk", folder: project });
    applySessionChange(things, { action: "start", until: "11:00", unmetNeeds: [] }, keep);
    const card = applySessionChange(
      things,
      { action: "change", until: "12:00", settings: { avoidedFolders: [project], avoidance: "avoid" } },
      keep,
    );
    expect(card.remainingMinutes).toBe(120);
    expect(card.active?.name).toBe("Walk");
    expect(card.settings).toEqual({
      avoidedFolders: [project],
      avoidance: "avoid",
      minimumImportance: 0,
      shortFirst: true,
    });
  });

  test("next asks for another Thing, and leaves out the active one", () => {
    const things = service();
    things.create({ name: "Walk", folder: project, fields: { importance: 1 } });
    things.create({ name: "Read", folder: project });
    applySessionChange(things, { action: "start", until: "12:00", unmetNeeds: [] }, keep);
    expect(sessionCard(things).active?.name).toBe("Walk");
    expect(applySessionChange(things, { action: "next" }, keep).active?.name).toBe("Read");
    // With nothing else to pick, the active Thing stays.
    things.delete(things.list().things.find((entry) => entry.thing.name === "Walk")?.path ?? "");
    // The engine counts a Thing as deleted once its delete date has passed.
    now = new Date("2026-12-20T09:01:00Z");
    expect(applySessionChange(things, { action: "next" }, keep).active?.name).toBe("Read");
  });

  test("a complete or a reject of the active Thing picks the next one", () => {
    const things = service();
    things.create({ name: "Walk", folder: project, fields: { importance: 1 } });
    things.create({ name: "Read", folder: project, fields: { importance: 0.5 } });
    things.create({ name: "Cook", folder: project, fields: { importance: 0 } });
    applySessionChange(things, { action: "start", until: "12:00", unmetNeeds: [] }, keep);
    const walk = sessionCard(things).active;
    expect(walk?.name).toBe("Walk");
    const afterDone = applySessionChange(
      things,
      { action: "thing", change: { action: "complete", reference: walk?.path ?? "" } },
      keep,
    );
    expect(afterDone.active?.name).toBe("Read");
    const afterReject = applySessionChange(
      things,
      {
        action: "thing",
        change: { action: "reject", reference: afterDone.active?.path ?? "", form: { needs: ["No rain"] } },
      },
      keep,
    );
    expect(afterReject.active?.name).toBe("Cook");
    expect(things.get(afterDone.active?.path ?? "").thing.needs).toEqual(["No rain"]);
  });

  test("a change of a Thing that is not active leaves the active Thing alone", () => {
    const things = service();
    things.create({ name: "Walk", folder: project, fields: { importance: 1 } });
    things.create({ name: "Read", folder: project });
    applySessionChange(things, { action: "start", until: "12:00", unmetNeeds: [] }, keep);
    const card = applySessionChange(
      things,
      { action: "thing", change: { action: "delete", reference: sessionCard(things).next.thing?.path ?? "" } },
      keep,
    );
    expect(card.active?.name).toBe("Walk");
  });

  test("an end keeps the active Thing, or clears it when the person did not finish it", () => {
    const things = service();
    things.create({ name: "Walk", folder: project });
    applySessionChange(things, { action: "start", until: "12:00", unmetNeeds: [] }, keep);
    const kept = applySessionChange(things, { action: "end", clearActive: false }, keep);
    expect(kept.running).toBe(false);
    expect(kept.active?.name).toBe("Walk");
    const cleared = applySessionChange(things, { action: "end", clearActive: true }, keep);
    expect(cleared.active).toBeNull();
  });

  test("a Need that the page shows hidden maps back to its real name, and a new secret is refused", () => {
    const things = service();
    things.saveNeed("token-123 room", "");
    const redact = (text: string): string => text.replaceAll("token-123", "[hidden]");
    applySessionChange(things, { action: "start", until: "11:00", unmetNeeds: ["[hidden] room"] }, redact);
    expect(things.session().session.unmetNeeds).toEqual(["token-123 room"]);
    expect(
      invalid(() => applySessionChange(things, { action: "change", unmetNeeds: ["token-123 garden"] }, redact)),
    ).toContain("secret");
  });

  test("an avoided folder that the page shows hidden maps back, and a new folder with a secret is refused", () => {
    const things = service();
    const hidden = "Projects/2026-01-01-1000-token-123";
    things.create({ name: "Walk", folder: hidden });
    things.setSessionSettings({ avoidedGroups: [hidden] });
    const redact = (text: string): string => text.replaceAll("token-123", "[hidden]");
    const card = redactSessionCard(sessionCard(things), redact);
    expect(card.settings.avoidedFolders).toEqual(["Projects/2026-01-01-1000-[hidden]"]);
    expect(card.folders).toEqual(["Projects/2026-01-01-1000-[hidden]"]);
    applySessionChange(
      things,
      { action: "change", settings: { avoidedFolders: card.settings.avoidedFolders } },
      redact,
    );
    expect(things.session().session.avoidedGroups).toEqual([hidden]);
    expect(
      invalid(() =>
        applySessionChange(things, { action: "change", settings: { avoidedFolders: ["Life/token-123"] } }, redact),
      ),
    ).toContain("secret");
    expect(things.session().session.avoidedGroups).toEqual([hidden]);
  });

  test("a change of only the Needs keeps the session and the active Thing", () => {
    const things = service();
    things.create({ name: "Walk", folder: project, fields: { needs: ["No rain"] } });
    things.create({ name: "Read", folder: project });
    applySessionChange(things, { action: "start", until: "11:00", unmetNeeds: [] }, keep);
    const before = sessionCard(things);
    now = new Date("2026-12-20T09:10:00Z");
    const after = applySessionChange(things, { action: "change", unmetNeeds: ["No rain"] }, keep);
    expect(after.active?.path).toBe(before.active?.path ?? "");
    expect(after.remainingMinutes).toBe(50);
    expect(after.unmetNeeds).toEqual(["No rain"]);
  });

  test("next and end work with no active Thing and with no session", () => {
    const things = service();
    expect(applySessionChange(things, { action: "next" }, keep)).toMatchObject({ running: false, active: null });
    expect(applySessionChange(things, { action: "end", clearActive: true }, keep)).toMatchObject({
      running: false,
      active: null,
    });
    things.create({ name: "Walk", folder: project });
    applySessionChange(things, { action: "start", until: "11:00", unmetNeeds: [] }, keep);
    applySessionChange(things, { action: "end", clearActive: true }, keep);
    applySessionChange(things, { action: "start", until: "11:00", unmetNeeds: [] }, keep);
    expect(sessionCard(things).active?.name).toBe("Walk");
    things.setActive(null);
    expect(applySessionChange(things, { action: "next" }, keep).active?.name).toBe("Walk");
  });
});
