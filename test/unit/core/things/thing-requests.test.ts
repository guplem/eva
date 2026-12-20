import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importanceLevels } from "../../../../src/core/things/engine/models.ts";
import { duration, ZonedDate } from "../../../../src/core/things/engine/zoned-date.ts";
import {
  applyThingChange,
  redactThingDetails,
  thingDetails,
  thingFormChanges,
  thingList,
  thingSearchList,
} from "../../../../src/core/things/thing-requests.ts";
import { placeLabel } from "../../../../src/core/things/thing-search.ts";
import { ThingsService } from "../../../../src/core/things/things-service.ts";
import { standardPromptOf } from "../../../../src/core/things/standard-prompts.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";

const zone = "Europe/Madrid";
const project = "Projects/2026-01-01-1000-example-app";
let vault: string;
let now: Date;
let ids: number;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-thing-requests-"));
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

function invalid(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (isEvaError(error, "thing_invalid")) return error.message;
    throw error;
  }
  throw new Error("No error");
}

describe("thingList", () => {
  test("lists the Things below a folder, and hides a finished and a deleted one (D9)", () => {
    const things = service();
    things.create({ name: "Open", folder: project });
    things.complete(things.create({ name: "Once", folder: project }).path);
    things.delete(things.create({ name: "Gone", folder: project }).path);
    things.create({ name: "Elsewhere", folder: "Projects/2026-01-02-1000-other" });
    expect(thingList(things, { folder: project, includeFinished: false }).things.map((thing) => thing.name)).toEqual([
      "Open",
    ]);
    expect(
      thingList(things, { folder: project, includeFinished: true })
        .things.map((thing) => thing.name)
        .sort(),
    ).toEqual(["Once", "Open"]);
  });

  test("says which Needs of a Thing the session marks as not met", () => {
    const things = service();
    things.create({ name: "Walk", folder: project, fields: { needs: ["No rain", "Daylight"] } });
    things.setUnmetNeeds(["no rain"]);
    expect(thingList(things, { folder: project, includeFinished: false }).things[0]?.unmetNeeds).toEqual(["No rain"]);
  });

  test("with a session, a Thing that does not fit in the time left is blocked, with both times (#1452)", () => {
    const things = service();
    things.create({ name: "Long", folder: project, fields: { durationMin: duration({ hours: 2 }) } });
    things.startSession(duration({ minutes: 20 }));
    const [card] = thingList(things, { folder: project, includeFinished: false }).things;
    expect(card?.state).toBe("blocked");
    expect(card?.blockReason).toBe("time");
    expect(card?.durationMinMinutes).toBe(120);
    expect(card?.sessionMinutesLeft).toBe(20);
    now = new Date(now.getTime() + 30_000);
    expect(thingList(things, { folder: project, includeFinished: false }).things[0]?.sessionMinutesLeft).toBe(19);
  });

  test("with no session, or a session that ended, the time sets no limit (#1452)", () => {
    const things = service();
    things.create({ name: "Long", folder: project, fields: { durationMin: duration({ hours: 2 }) } });
    const first = thingList(things, { folder: project, includeFinished: false }).things[0];
    expect([first?.state, first?.sessionMinutesLeft]).toEqual(["ready", null]);
    things.startSession(duration({ minutes: 20 }));
    now = new Date(now.getTime() + 21 * 60_000);
    const ended = thingList(things, { folder: project, includeFinished: false }).things[0];
    expect([ended?.state, ended?.sessionMinutesLeft]).toEqual(["ready", null]);
  });

  test("an empty folder gives no Thing", () => {
    expect(thingList(service(), { folder: project, includeFinished: false }).things).toEqual([]);
  });
});

describe("thingDetails", () => {
  test("gives the view, the Needs and the other Things that a dependency can name", () => {
    const things = service();
    const first = things.create({ name: "First", folder: project });
    things.create({ name: "Gone", folder: project });
    things.delete("id-2");
    const second = things.create({ name: "Second", folder: project, fields: { needs: ["At home"] } });
    const details = thingDetails(things, second.path);
    expect(details.thing.name).toBe("Second");
    expect(details.needs.map((need) => need.name)).toEqual(["At home"]);
    expect(details.others.map((other) => other.name)).toEqual(["First"]);
    expect(details.others[0]?.path).toBe(first.path);
    expect(details.zone).toBe(zone);
    expect(details.editable).toEqual({ name: true, description: true });
  });

  test("names the dependency that blocks a Thing", () => {
    const things = service();
    const first = things.create({ name: "First", folder: project });
    const second = things.create({ name: "Second", folder: project });
    things.edit(
      second.path,
      thingFormChanges(things, second.path, {
        dependencies: [{ thingId: first.thing.id ?? "", completionCriteria: "temporallyFinished" }],
      }),
    );
    const details = thingDetails(things, "id-2");
    expect(details.thing.blockReason).toBe("dependency");
    expect(details.thing.dependencies.map((dependency) => [dependency.name, dependency.completed])).toEqual([
      ["First", false],
    ]);
  });
});

describe("redactThingDetails", () => {
  test("hides a secret and marks the field as read only", () => {
    const things = service();
    const entry = things.create({ name: "Call", folder: project, fields: { description: "pin 1234" } });
    const redact = (text: string): string => text.replace("1234", "****");
    const details = redactThingDetails(thingDetails(things, entry.path), redact);
    expect(details.thing.description).toBe("pin ****");
    expect(details.editable).toEqual({ name: true, description: false });
  });
});

describe("thingFormChanges", () => {
  test("reads each field of the form as the engine stores it", () => {
    const things = service();
    const entry = things.create({ name: "Plan", folder: project });
    const changes = thingFormChanges(things, entry.path, {
      name: "Plan the trip",
      description: "",
      importance: "critical",
      durationMin: "5m",
      durationMax: "30m",
      startDate: "2026-12-21T09:00",
      finishDate: null,
      repetitions: 2,
      repetitionsUnit: "week",
      wait: 1,
      waitUnit: "day",
      weeklySchedule: ["mon-fri 09:00-17:00"],
      needs: ["At home"],
      dependencies: [],
    });
    expect(changes.name).toBe("Plan the trip");
    expect(changes.description).toBeNull();
    expect(changes.importance).toBe(importanceLevels.critical);
    expect(changes.durationMin).toBe(duration({ minutes: 5 }));
    expect(changes.durationMax).toBe(duration({ minutes: 30 }));
    expect(changes.startDate?.equals(ZonedDate.of(zone, 2026, 12, 21, 9))).toBe(true);
    expect(changes.finishDate).toBeNull();
    expect([changes.repetitions, changes.repetitionsUnit, changes.wait, changes.waitUnit]).toEqual([
      2,
      "week",
      1,
      "day",
    ]);
    expect(changes.weeklySchedule?.list?.length).toBe(1);
    expect(changes.needs).toEqual(["At home"]);
    expect(changes.dependencies).toEqual([]);
  });

  test("leaves out each field that the form does not name", () => {
    const things = service();
    const entry = things.create({ name: "Plan", folder: project });
    expect(thingFormChanges(things, entry.path, { importance: "desirable" })).toEqual({
      importance: importanceLevels.desirable,
    });
  });

  test("an edit through the service changes the file", () => {
    const things = service();
    const entry = things.create({ name: "Plan", folder: project });
    things.edit(entry.path, thingFormChanges(things, entry.path, { durationMax: "1h 30m" }));
    expect(readFileSync(join(vault, entry.path), "utf8")).toContain("1h 30m");
  });

  test("refuses a value that it cannot read, with a reason", () => {
    const things = service();
    const entry = things.create({ name: "Plan", folder: project });
    expect(invalid(() => thingFormChanges(things, entry.path, { durationMin: "soon" }))).toContain("duration");
    expect(invalid(() => thingFormChanges(things, entry.path, { startDate: "tomorrow" }))).toContain("date");
    expect(invalid(() => thingFormChanges(things, entry.path, { importance: "huge" }))).toContain("importance");
    expect(invalid(() => thingFormChanges(things, entry.path, { repetitionsUnit: "decade" }))).toContain("unit");
    expect(invalid(() => thingFormChanges(things, entry.path, { repetitions: 0 }))).toContain("1 or more");
    expect(invalid(() => thingFormChanges(things, entry.path, { weeklySchedule: ["sometimes"] }))).toContain(
      "schedule",
    );
  });

  test("refuses a minimum duration longer than the maximum", () => {
    const things = service();
    const entry = things.create({ name: "Plan", folder: project });
    expect(invalid(() => thingFormChanges(things, entry.path, { durationMin: "5h" }))).toContain("minimum");
  });

  test("refuses a dependency on the Thing itself", () => {
    const things = service();
    const entry = things.create({ name: "Plan", folder: project });
    expect(
      invalid(() =>
        thingFormChanges(things, entry.path, {
          dependencies: [{ thingId: entry.thing.id ?? "", completionCriteria: "fullyFinished" }],
        }),
      ),
    ).toContain("itself");
  });

  test("works for a new Thing with no reference", () => {
    const things = service();
    expect(thingFormChanges(things, null, { importance: "mandatory" })).toEqual({
      importance: importanceLevels.mandatory,
    });
  });
});

describe("applyThingChange", () => {
  const keep = (text: string): string => text;

  test("creates a Thing in the folder with the fields of the form", () => {
    const things = service();
    const created = applyThingChange(
      things,
      { action: "create", name: "Buy paint", folder: project, form: { importance: "critical" } },
      keep,
    );
    expect(created.path).toBe(`${project}/Buy paint.thing.md`);
    expect(created.thing.importance).toBe(importanceLevels.critical);
  });

  test("completes, removes the completion, deletes and restores, and the file changes each time", () => {
    const things = service();
    const { path } = things.create({ name: "Paint", folder: project });
    const text = (): string => readFileSync(join(vault, path), "utf8");
    applyThingChange(things, { action: "complete", reference: path }, keep);
    const done = thingDetails(things, path).thing.completionDates[0] ?? "";
    expect(text()).toContain("completionDates");
    applyThingChange(things, { action: "uncomplete", reference: path, at: done }, keep);
    expect(thingDetails(things, path).thing.completionDates).toEqual([]);
    applyThingChange(things, { action: "delete", reference: path }, keep);
    expect(thingDetails(things, path).thing.deleted).toBe(true);
    applyThingChange(things, { action: "restore", reference: path }, keep);
    expect(thingDetails(things, path).thing.deleted).toBe(false);
  });

  test("rejects with a Need, which the session then marks as not met", () => {
    const things = service();
    const { path } = things.create({ name: "Walk", folder: project });
    applyThingChange(things, { action: "reject", reference: path, form: { needs: ["No rain"] } }, keep);
    const details = thingDetails(things, path);
    expect(details.thing.lastRejection).not.toBeNull();
    expect(details.thing.needs).toEqual(["No rain"]);
    expect(details.thing.unmetNeeds).toEqual(["No rain"]);
  });

  test("refuses a change to a file that changed since the person saw it", () => {
    const things = service();
    const { path } = things.create({ name: "Paint", folder: project });
    const { version } = thingDetails(things, path);
    things.edit(path, { importance: 1 });
    expect(() => applyThingChange(things, { action: "complete", reference: path, version }, keep)).toThrow(
      "changed since",
    );
    const fresh = thingDetails(things, path).version;
    applyThingChange(things, { action: "complete", reference: path, version: fresh }, keep);
  });

  test("refuses to change a text in which Eva hid a secret, and allows the other fields", () => {
    const things = service();
    const { path } = things.create({ name: "Call", folder: project, fields: { description: "pin 1234" } });
    const redact = (text: string): string => text.replace("1234", "****");
    expect(
      invalid(() => applyThingChange(things, { action: "edit", reference: path, form: { description: "x" } }, redact)),
    ).toContain("secret");
    applyThingChange(things, { action: "edit", reference: path, form: { importance: "critical" } }, redact);
    expect(things.get(path).thing.description).toBe("pin 1234");
  });

  test("refuses to remove a completion that the Thing does not have", () => {
    const things = service();
    const { path } = things.create({ name: "Paint", folder: project });
    expect(
      invalid(() => applyThingChange(things, { action: "uncomplete", reference: path, at: "2026-01-01" }, keep)),
    ).toContain("no completion");
  });
});

describe("the dependencies of a form", () => {
  test("names each Thing once, keeps a dependency on a gone Thing, and refuses an unknown id", () => {
    const things = service();
    const first = things.create({ name: "First", folder: project });
    const second = things.create({ name: "Second", folder: project });
    const id = first.thing.id ?? "";
    const twice = thingFormChanges(things, second.path, {
      dependencies: [
        { thingId: id, completionCriteria: "fullyFinished" },
        { thingId: id, completionCriteria: "temporallyFinished" },
      ],
    });
    expect(twice.dependencies?.map((dependency) => [dependency.thingId, dependency.completionCriteria])).toEqual([
      [id, "fullyFinished"],
    ]);
    things.edit(second.path, twice);
    rmSync(join(vault, first.path));
    const kept = thingFormChanges(things, second.path, {
      dependencies: [{ thingId: id, completionCriteria: "fullyFinished" }],
    });
    expect(kept.dependencies?.map((dependency) => dependency.thingId)).toEqual([id]);
    expect(
      invalid(() =>
        thingFormChanges(things, second.path, {
          dependencies: [{ thingId: "nobody", completionCriteria: "fullyFinished" }],
        }),
      ),
    ).toContain("No Thing has the id nobody");
  });

  test("refuses a wait below 0 and a wrong unit of the wait", () => {
    const things = service();
    const entry = things.create({ name: "Plan", folder: project });
    expect(invalid(() => thingFormChanges(things, entry.path, { wait: -1 }))).toContain("0 or more");
    expect(invalid(() => thingFormChanges(things, entry.path, { waitUnit: "ages" }))).toContain("unit");
  });
});

describe("secrets in the form", () => {
  const redact = (text: string): string => text.replace(/ghp_\w+/gu, "****");

  test("refuses a new secret in a name, a description or a Need, as a save in Files does", () => {
    const things = service();
    const { path } = things.create({ name: "Call", folder: project });
    for (const form of [{ description: "token ghp_abc" }, { name: "ghp_abc" }, { needs: ["ghp_abc"] }])
      expect(invalid(() => applyThingChange(things, { action: "edit", reference: path, form }, redact))).toContain(
        "secret",
      );
    expect(
      invalid(() =>
        applyThingChange(things, { action: "reject", reference: path, form: { needs: ["ghp_x"] } }, redact),
      ),
    ).toContain("secret");
    expect(
      invalid(() => applyThingChange(things, { action: "create", name: "ghp_abc", folder: project, form: {} }, redact)),
    ).toContain("secret");
    expect(things.get(path).thing.description).toBeNull();
  });

  test("redacts the sentence and the name of each Need", () => {
    const things = service();
    const { path } = things.create({ name: "Call", folder: project });
    things.saveNeed("Online", "with key ghp_abc");
    const details = redactThingDetails(thingDetails(things, path), redact);
    expect(details.needs).toEqual([{ name: "Online", sentence: "with key ****" }]);
  });
});

describe("the version of a Thing", () => {
  test("does not change when Eva writes outside data, such as the calendar event", () => {
    const things = service();
    const { path } = things.create({ name: "Dentist", folder: project });
    const { version } = thingDetails(things, path);
    things.setHeaderData(path, "calendar", { eventId: "e1", etag: "t1" });
    expect(thingDetails(things, path).version).toBe(version);
    applyThingChange(things, { action: "complete", reference: path, version }, (text) => text);
  });

  test("refuses a change of the Needs when Eva hid a secret in one of them", () => {
    const things = service();
    const { path } = things.create({ name: "Call", folder: project, fields: { needs: ["Key ghp_abc"] } });
    const redact = (text: string): string => text.replace(/ghp_\w+/gu, "****");
    expect(
      invalid(() =>
        applyThingChange(things, { action: "edit", reference: path, form: { needs: ["Key ****", "Home"] } }, redact),
      ),
    ).toContain("secret");
  });
});

describe("the Things of Eva (#1417)", () => {
  const keep = (text: string): string => text;

  function evaService(): ThingsService {
    return new ThingsService({
      vaultPath: vault,
      owner: "eva",
      clock: { now: () => now },
      timeZone: () => zone,
      newId: () => `id-${String(++ids)}`,
    });
  }

  test("a create with no folder goes to .eva/Things, and writes the fields of Eva's work", () => {
    const things = evaService();
    const created = applyThingChange(
      things,
      {
        action: "create",
        name: "Mail",
        form: { description: "Check the mail.", model: "haiku", text: "Hello.", file: "Notes/plan.md", enabled: false },
      },
      keep,
    );
    expect(created.path).toBe(".eva/Things/Mail.thing.md");
    const details = thingDetails(things, created.path);
    expect(details.thing.evaWork).toEqual({
      model: "haiku",
      enabled: false,
      text: "Hello.",
      file: "Notes/plan.md",
      standard: null,
      standardEdited: false,
    });
    expect(thingList(things, { folder: ".eva/Things", includeFinished: false }).things[0]?.evaWork).toEqual(
      details.thing.evaWork,
    );
  });

  test("an edit changes only the fields that it names, and null removes one", () => {
    const things = evaService();
    const { path } = applyThingChange(
      things,
      { action: "create", name: "Mail", form: { description: "Go.", model: "opus", text: "Hi." } },
      keep,
    );
    applyThingChange(things, { action: "edit", reference: path, form: { model: null, enabled: true } }, keep);
    expect(thingDetails(things, path).thing.evaWork).toEqual({
      model: null,
      enabled: true,
      text: "Hi.",
      file: null,
      standard: null,
      standardEdited: false,
    });
    expect(readFileSync(join(vault, path), "utf8")).not.toContain("enabled");
    applyThingChange(things, { action: "edit", reference: path, form: { enabled: false, text: "" } }, keep);
    expect(thingDetails(things, path).thing.evaWork).toEqual({
      model: null,
      enabled: false,
      text: null,
      file: null,
      standard: null,
      standardEdited: false,
    });
  });

  test("a card names a standard prompt only when this Eva knows it, as the runner does (#1420)", () => {
    const things = evaService();
    const { path } = applyThingChange(things, { action: "create", name: "Briefing", form: {} }, keep);
    things.setHeaderData(path, "standard", "morning-briefing");
    expect(thingDetails(things, path).thing.evaWork?.standard).toBe("morning-briefing");
    // A typo or a name of a newer Eva runs only the body, so the page must not say that a standard prompt runs.
    things.setHeaderData(path, "standard", "no-such-prompt");
    expect(thingDetails(things, path).thing.evaWork?.standard).toBeNull();
  });

  test("a card says whether the body is the shipped standard prompt or the person's own text (#1442)", () => {
    const things = evaService();
    const { path } = applyThingChange(
      things,
      { action: "create", name: "Briefing", form: { description: standardPromptOf("morning-briefing") ?? "" } },
      keep,
    );
    things.setHeaderData(path, "standard", "morning-briefing");
    expect(thingDetails(things, path).thing.evaWork).toMatchObject({
      standard: "morning-briefing",
      standardEdited: false,
    });
    const file = join(vault, path);
    writeFileSync(file, readFileSync(file, "utf8").replaceAll("\n", "\r\n"));
    expect(thingDetails(things, path).thing.evaWork).toMatchObject({ standardEdited: false });
    applyThingChange(things, { action: "edit", reference: path, form: { description: "My own briefing." } }, keep);
    expect(thingDetails(things, path).thing.evaWork).toMatchObject({
      standard: "morning-briefing",
      standardEdited: true,
    });
  });

  test("a change of a field of Eva's work changes the version", () => {
    const things = evaService();
    const { path } = applyThingChange(things, { action: "create", name: "Mail", form: { description: "Go." } }, keep);
    const { version } = thingDetails(things, path);
    applyThingChange(things, { action: "edit", reference: path, form: { text: "Hi." } }, keep);
    expect(thingDetails(things, path).version).not.toBe(version);
  });

  test("refuses an unknown model and a file in a scratch folder", () => {
    const things = evaService();
    expect(
      invalid(() => applyThingChange(things, { action: "create", name: "A", form: { model: "bigger" } }, keep)),
    ).toContain("model");
    expect(
      invalid(() =>
        applyThingChange(things, { action: "create", name: "A", form: { file: ".eva/scratch/a.md" } }, keep),
      ),
    ).toContain("scratch");
    expect(things.list().things).toEqual([]);
  });

  test("redacts the text and the file, and refuses a new secret in them", () => {
    const redact = (text: string): string => text.replace(/ghp_\w+/gu, "****");
    const things = evaService();
    const { path } = things.create({ name: "Mail" });
    things.setHeaderData(path, "text", "key ghp_abc");
    expect(redactThingDetails(thingDetails(things, path), redact).thing.evaWork?.text).toBe("key ****");
    expect(
      invalid(() => applyThingChange(things, { action: "edit", reference: path, form: { text: "x" } }, redact)),
    ).toContain("secret");
    expect(
      invalid(() => applyThingChange(things, { action: "create", name: "B", form: { text: "ghp_new" } }, redact)),
    ).toContain("secret");
  });
});

describe("the fields of Eva's work on a Thing of the person (#1417)", () => {
  test("show as none, and a form that names them is refused", () => {
    const things = service();
    const { path } = things.create({ name: "Paint", folder: project });
    expect(thingDetails(things, path).thing.evaWork).toBeNull();
    for (const form of [{ model: "haiku" }, { enabled: false }, { text: "Hi." }, { file: "Notes/a.md" }])
      expect(
        invalid(() => applyThingChange(things, { action: "edit", reference: path, form }, (text) => text)),
      ).toContain("Eva's work");
  });
});

describe("thingSearchList", () => {
  test("lists every Thing of the person, also a finished, a deleted and a loose one, with its place", () => {
    const things = service();
    things.create({ name: "Loose" });
    things.create({ name: "In project", folder: project });
    things.complete(things.create({ name: "Once", folder: project }).path);
    things.delete(things.create({ name: "Gone" }).path);
    const answer = thingSearchList(things);
    expect(answer.things.map((thing) => thing.name).sort()).toEqual(["Gone", "In project", "Loose", "Once"]);
    expect(answer.places).toEqual([
      { folder: "Life/Things", label: "No project or case" },
      { folder: project, label: "example-app" },
    ]);
    const once = answer.things.find((thing) => thing.name === "Once");
    expect(once?.completions).toContain("fullyFinished");
    expect(once?.place).toBe("example-app");
    expect(once?.updated).not.toBeNull();
  });

  test("gives the order of the prioritization, and the days left to the finish", () => {
    const things = service();
    things.create({ name: "Low", fields: { importance: 0 } });
    things.create({
      name: "High",
      fields: {
        importance: 1,
        finishDate: ZonedDate.fromMicroseconds(Date.parse("2026-12-23T10:00:00Z") * 1000, zone),
      },
    });
    const answer = thingSearchList(things);
    const byOrder = answer.things.toSorted((a, b) => a.order - b.order).map((thing) => thing.name);
    expect(byOrder).toEqual(["High", "Low"]);
    expect(answer.things.find((thing) => thing.name === "High")?.daysLeft).toBe(3);
    expect(answer.things.find((thing) => thing.name === "High")?.importanceValue).toBe(1);
    expect(answer.things.find((thing) => thing.name === "Low")?.daysLeft).toBeNull();
  });

  test("lists the Needs of the list and the Needs that a Thing names", () => {
    const things = service();
    things.create({ name: "Walk", fields: { needs: ["No rain"] } });
    expect(thingSearchList(things).needs).toEqual(["No rain"]);
  });
});

describe("placeLabel", () => {
  test("names a project and a case without their dates, and the person's own folder in words", () => {
    expect(placeLabel("Projects/2026-01-01-1000-example-app", "Life/Things")).toBe("example-app");
    expect(placeLabel("Life/Cases/2026-05-15-phone-repair", "Life/Things")).toBe("phone-repair");
    expect(placeLabel("Life/Things", "Life/Things")).toBe("No project or case");
    expect(placeLabel("Notes", "Life/Things")).toBe("Notes");
    expect(placeLabel("Life/Cases/2026-05-15-2025-taxes", "Life/Things")).toBe("2025-taxes");
  });
});

describe("thingSearchList days left", () => {
  test("a done or a deleted Thing has no days left, as the due-soon notice skips it", () => {
    const things = service();
    const past = ZonedDate.fromMicroseconds(Date.parse("2026-11-20T10:00:00Z") * 1000, zone);
    things.complete(things.create({ name: "Done", fields: { finishDate: past } }).path);
    things.delete(things.create({ name: "Gone", fields: { finishDate: past } }).path);
    const open = things.create({ name: "Late", fields: { finishDate: past } });
    const answer = thingSearchList(things);
    const days = (name: string): number | null | undefined =>
      answer.things.find((thing) => thing.name === name)?.daysLeft;
    expect(days("Done")).toBeNull();
    expect(days("Gone")).toBeNull();
    expect(days("Late")).toBe(-30);
    expect(open.path).toContain("Late");
  });
});
