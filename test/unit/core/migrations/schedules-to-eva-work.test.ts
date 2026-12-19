import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homePaths, type HomePaths } from "../../../../src/core/settings/home.ts";
import { migrationBackupPath, runMigrations } from "../../../../src/core/migrations/migration-runner.ts";
import { migrations } from "../../../../src/core/migrations/migrations.ts";
import { makeSchedulesToEvaWork, schedulesToEvaWork } from "../../../../src/core/migrations/schedules-to-eva-work.ts";
import { ThingsService } from "../../../../src/core/things/things-service.ts";
import { ZonedDate } from "../../../../src/core/things/engine/zoned-date.ts";
let root: string;
let paths: HomePaths;
let vault: string;
/** The moment of the migration and of the runs after it. */
let now: Date;
let zone: string;
/** The computer's zone before the test: with no zone setting, the migration uses the computer's zone. */
let machineZone: string | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "eva-schedules-to-eva-work-"));
  paths = homePaths(join(root, "home"));
  vault = join(root, "vault");
  mkdirSync(paths.stateFolder, { recursive: true });
  mkdirSync(join(vault, ".eva"), { recursive: true });
  // A Saturday.
  now = new Date("2026-12-19T09:00:00Z");
  zone = "UTC";
  machineZone = process.env.TZ;
  process.env.TZ = "UTC";
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  if (machineZone === undefined) delete process.env.TZ;
  else process.env.TZ = machineZone;
});

const statePath = (): string => join(paths.stateFolder, "schedules-state.json");

function schedules(...entries: unknown[]): void {
  writeFileSync(join(vault, ".eva", "schedules.json"), JSON.stringify({ version: 1, schedules: entries }, null, 2));
}

function states(entries: Record<string, unknown>): void {
  writeFileSync(statePath(), JSON.stringify({ version: 1, schedules: entries }));
}

function migrate(): { applied: string[]; later: string[] } {
  const result = runMigrations({
    store: "vault",
    migrations: [makeSchedulesToEvaWork(() => now)],
    paths,
    vaultPath: vault,
    version: "6.0.0",
    now: () => now,
  });
  if (result.kind !== "done") throw new Error(`unexpected ${result.kind}: ${JSON.stringify(result)}`);
  return { applied: result.applied, later: result.later };
}

function things(): ThingsService {
  return new ThingsService({ vaultPath: vault, owner: "eva", clock: { now: () => now }, timeZone: () => zone });
}

function thingFile(name: string): string {
  return readFileSync(join(vault, ".eva", "Things", `${name}.thing.md`), "utf-8");
}

/** The wall-clock time of a moment in the zone, `YYYY-MM-DDTHH:MM`. */
function wall(moment: Date): string {
  const date = ZonedDate.fromMicroseconds(moment.getTime() * 1000, zone);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${String(date.year)}-${pad(date.month)}-${pad(date.day)}T${pad(date.hour)}:${pad(date.minute)}`;
}

/**
 * Runs the rounds of the runner from now until [until], one every [stepMinutes], as the runner picks: each ready
 * Thing that is on runs once in a round, and its completion is the start of the round. Gives each run as
 * `<id> <wall-clock time>`.
 */
function simulate(until: string, stepMinutes = 10): string[] {
  const runs: string[] = [];
  const end = new Date(until).getTime();
  for (; now.getTime() <= end; now = new Date(now.getTime() + stepMinutes * 60_000)) {
    const service = things();
    const avoid: string[] = [];
    for (;;) {
      const next = service.nextReady({ avoid });
      if (next === null) break;
      avoid.push(next.path);
      if (service.headerData(next.path, "enabled") === false) continue;
      const id = next.thing.id ?? next.path;
      service.complete(id, ZonedDate.fromMicroseconds(now.getTime() * 1000, zone));
      runs.push(`${id} ${wall(now)}`);
    }
  }
  return runs;
}

describe("schedulesToEvaWork (#1417)", () => {
  test("is a dated vault migration in the list", () => {
    expect(schedulesToEvaWork.store).toBe("vault");
    expect(schedulesToEvaWork.id).toBe("2026-12-19-schedules-to-eva-work");
    expect(migrations).toContain(schedulesToEvaWork);
  });

  test("with no schedules file, it is done, and the old state file goes", () => {
    states({});
    expect(migrate().applied).toEqual(["2026-12-19-schedules-to-eva-work"]);
    expect(existsSync(statePath())).toBe(false);
    expect(existsSync(join(vault, ".eva", "Things"))).toBe(false);
  });

  test("a schedules file that is not JSON waits for its repair", () => {
    writeFileSync(join(vault, ".eva", "schedules.json"), "{ not json");
    expect(migrate()).toEqual({ applied: [], later: ["2026-12-19-schedules-to-eva-work"] });
    expect(readFileSync(join(vault, ".eva", "schedules.json"), "utf-8")).toBe("{ not json");
  });

  test("it writes one Thing for each valid entry, deletes the old files, and keeps a copy of each", () => {
    schedules(
      { id: "mail", name: "Check the mail", at: "12:45", prompt: "Any mail?", model: "haiku" },
      { id: "water", name: "Water", at: "10:00", text: "Drink water.", file: "Notes/water.md", enabled: false },
      { id: "Bad id", name: "Bad", at: "10:00", prompt: "x" },
      { id: "nothing", name: "Nothing", at: "10:00" },
      { id: "scratch", name: "Scratch", at: "10:00", file: ".eva/scratch/a.md" },
    );
    states({});
    expect(migrate().applied).toEqual(["2026-12-19-schedules-to-eva-work"]);
    expect(readdirSync(join(vault, ".eva", "Things")).sort()).toEqual(["Check the mail.thing.md", "Water.thing.md"]);
    expect(existsSync(join(vault, ".eva", "schedules.json"))).toBe(false);
    expect(existsSync(statePath())).toBe(false);
    expect(existsSync(migrationBackupPath(paths, schedulesToEvaWork, join(".eva", "schedules.json")))).toBe(true);
    expect(existsSync(migrationBackupPath(paths, schedulesToEvaWork, join("machine", "schedules-state.json")))).toBe(
      true,
    );

    const service = things();
    expect(service.list({ includeFinished: true }).broken).toEqual([]);
    const mail = service.get("mail");
    expect(mail.thing.name).toBe("Check the mail");
    expect(mail.thing.description?.trim()).toBe("Any mail?");
    expect(service.headerData("mail", "model")).toBe("haiku");
    expect(service.headerData("mail", "enabled")).toBeUndefined();
    expect(service.headerData("water", "text")).toBe("Drink water.");
    expect(service.headerData("water", "file")).toBe("Notes/water.md");
    expect(service.headerData("water", "enabled")).toBe(false);
    expect(service.get("water").thing.description ?? "").toBe("");
  });

  test("a name that a file cannot hold keeps its name in the header, and a taken name gets a number", () => {
    schedules(
      { id: "pay", name: "Pay A/B", at: "10:00", prompt: "Pay." },
      { id: "con", name: "CON", at: "10:00", prompt: "Con." },
      { id: "first", name: "Same", at: "10:00", prompt: "One." },
      { id: "second", name: "same", at: "11:00", prompt: "Two." },
    );
    migrate();
    expect(readdirSync(join(vault, ".eva", "Things")).sort()).toEqual([
      "Pay A-B.thing.md",
      "Same.thing.md",
      "_CON.thing.md",
      "same (2).thing.md",
    ]);
    expect(things().get("pay").thing.name).toBe("Pay A/B");
    expect(things().get("con").thing.name).toBe("CON");
    expect(things().get("second").thing.name).toBe("same");
  });

  test("a second run writes no Thing twice", () => {
    mkdirSync(join(vault, ".eva", "Things"), { recursive: true });
    writeFileSync(join(vault, ".eva", "Things", "Mail.thing.md"), "---\nid: mail\n---\n\nKept.\n");
    schedules({ id: "mail", name: "Check the mail", at: "12:45", prompt: "Any mail?" });
    migrate();
    expect(readdirSync(join(vault, ".eva", "Things"))).toEqual(["Mail.thing.md"]);
    expect(thingFile("Mail")).toContain("Kept.");
  });

  test("the dates have the offset of the person's zone", () => {
    zone = "Europe/Madrid";
    mkdirSync(join(vault, ".eva", "settings"), { recursive: true });
    writeFileSync(join(vault, ".eva", "settings", "settings.json"), JSON.stringify({ timeZone: zone }));
    schedules({ id: "once", name: "Once", from: "2026-12-20T15:30", prompt: "Once." });
    migrate();
    expect(thingFile("Once")).toContain("startDate: 2026-12-20T15:30:00+01:00");
  });

  test("with no zone setting, the dates have the offset of the computer's zone, as the runner reads them", () => {
    process.env.TZ = "America/New_York";
    schedules({ id: "once", name: "Once", from: "2026-12-20T15:30", prompt: "Once." });
    migrate();
    expect(thingFile("Once")).toContain("startDate: 2026-12-20T15:30:00-05:00");
  });

  test("a schedules file of another version, or with no list, waits and changes nothing", () => {
    for (const content of [
      { version: 2, schedules: [{ id: "mail", name: "Mail", at: "12:45", prompt: "Any mail?" }] },
      { version: 1, schedules: { mail: {} } },
      { version: 1 },
    ]) {
      writeFileSync(join(vault, ".eva", "schedules.json"), JSON.stringify(content));
      states({});
      expect(migrate()).toEqual({ applied: [], later: ["2026-12-19-schedules-to-eva-work"] });
      expect(existsSync(join(vault, ".eva", "Things"))).toBe(false);
      expect(existsSync(statePath())).toBe(true);
    }
  });

  test("a model that the core does not know is dropped", () => {
    schedules(
      { id: "known", name: "Known", at: "12:45", prompt: "Go.", model: "sonnet" },
      { id: "unknown", name: "Unknown", at: "12:45", prompt: "Go.", model: "gpt-9" },
    );
    migrate();
    expect(things().headerData("known", "model")).toBe("sonnet");
    expect(things().headerData("unknown", "model")).toBeUndefined();
  });

  test("a failure halfway keeps the schedules file, and the next run converts it with its state", () => {
    now = new Date("2026-12-19T08:20:00Z");
    schedules({ id: "daily", name: "Daily", at: "08:00", prompt: "Go." });
    states({ daily: { firstSeen: "2026-12-01T08:00", lastFired: "2026-12-18T08:00", announced: null } });
    // A file where the folder of the copy of the schedules file must go: the copy, and so the delete, fails.
    const blocker = join(paths.stateFolder, "migration-backups", schedulesToEvaWork.id, "vault", ".eva");
    mkdirSync(join(blocker, ".."), { recursive: true });
    writeFileSync(blocker, "");
    const failed = runMigrations({
      store: "vault",
      migrations: [makeSchedulesToEvaWork(() => now)],
      paths,
      vaultPath: vault,
      version: "6.0.0",
      now: () => now,
    });
    expect(failed.kind).toBe("failed");
    expect(existsSync(join(vault, ".eva", "schedules.json"))).toBe(true);
    expect(readdirSync(join(vault, ".eva", "Things"))).toEqual([]);

    rmSync(blocker);
    expect(migrate().applied).toEqual(["2026-12-19-schedules-to-eva-work"]);
    expect(existsSync(join(vault, ".eva", "schedules.json"))).toBe(false);
    // The state survived in its copy: today's slot did not run yet, so it still runs.
    expect(simulate("2026-12-19T09:30:00Z")).toEqual(["daily 2026-12-19T08:20"]);
  });
});

describe("the runs of a converted schedule (#1417)", () => {
  test("daily: once a day at its time", () => {
    schedules({ id: "daily", name: "Daily", at: "12:45", prompt: "Go." });
    migrate();
    expect(simulate("2026-12-21T09:00:00Z")).toEqual(["daily 2026-12-19T12:50", "daily 2026-12-20T12:50"]);
  });

  test("on Monday and Friday: only on those days", () => {
    schedules({ id: "days", name: "Days", at: "08:00", days: ["mon", "fri"], prompt: "Go." });
    migrate();
    expect(simulate("2026-12-27T09:00:00Z", 30)).toEqual(["days 2026-12-21T08:00", "days 2026-12-25T08:00"]);
  });

  test("every 2 hours: from the last slot, with no window", () => {
    schedules({ id: "hours", name: "Hours", every: "2h", from: "2026-12-19T08:00", prompt: "Go." });
    migrate();
    expect(simulate("2026-12-19T15:00:00Z")).toEqual([
      "hours 2026-12-19T10:00",
      "hours 2026-12-19T12:00",
      "hours 2026-12-19T14:00",
    ]);
  });

  test("every 3 days: at the time of its first run", () => {
    schedules({ id: "three", name: "Three", every: "3d", from: "2026-12-19T10:00", prompt: "Go." });
    migrate();
    expect(simulate("2026-12-26T09:00:00Z")).toEqual([
      "three 2026-12-19T10:00",
      "three 2026-12-22T10:00",
      "three 2026-12-25T10:00",
    ]);
  });

  test("every 2 weeks: on the day of its first run, after the run that the state records", () => {
    schedules({ id: "weeks", name: "Weeks", every: "2w", from: "2026-12-14T07:00", prompt: "Go." });
    states({ weeks: { firstSeen: "2026-12-10T07:00", lastFired: "2026-12-14T07:00", announced: null } });
    migrate();
    expect(simulate("2027-01-12T09:00:00Z", 30)).toEqual(["weeks 2026-12-28T07:00", "weeks 2027-01-11T07:00"]);
  });

  test("a one-off: once, at its time", () => {
    schedules({ id: "once", name: "Once", from: "2026-12-20T15:30", prompt: "Go." });
    migrate();
    expect(simulate("2026-12-22T09:00:00Z")).toEqual(["once 2026-12-20T15:30"]);
  });

  test("a one-off that ran is finished", () => {
    schedules({ id: "once", name: "Once", from: "2026-12-19T08:00", prompt: "Go." });
    states({ once: { firstSeen: "2026-12-18T08:00", lastFired: "2026-12-19T08:00", announced: null } });
    migrate();
    expect(things().list().things).toEqual([]);
    expect(simulate("2026-12-20T09:00:00Z")).toEqual([]);
  });

  test("a one-off that Eva missed while she was off runs at the next round", () => {
    schedules({ id: "once", name: "Once", from: "2026-12-19T08:00", prompt: "Go." });
    states({
      once: {
        firstSeen: "2026-12-18T08:00",
        lastFired: null,
        announced: null,
        onceSeen: { from: "2026-12-19T08:00", at: "2026-12-18T08:00" },
      },
    });
    migrate();
    expect(simulate("2026-12-19T10:00:00Z")).toEqual(["once 2026-12-19T09:00"]);
  });

  test("until: no run after its last day", () => {
    schedules({ id: "until", name: "Until", at: "12:45", until: "2026-12-20", prompt: "Go." });
    migrate();
    expect(thingFile("Until")).toContain("finishDate: 2026-12-21T00:00:00+00:00");
    expect(simulate("2026-12-23T09:00:00Z")).toEqual(["until 2026-12-19T12:50", "until 2026-12-20T12:50"]);
  });

  test("until, late at night: the last day still runs after midnight", () => {
    now = new Date("2026-12-19T22:00:00Z");
    schedules({ id: "late", name: "Late", at: "23:50", until: "2026-12-20", prompt: "Go." });
    states({ late: { firstSeen: "2026-12-01T08:00", lastFired: "2026-12-18T23:50", announced: null } });
    migrate();
    expect(thingFile("Late")).toContain("finishDate: 2026-12-21T00:50:00+00:00");
    // Rounds each 30 minutes: the runs fall after midnight.
    expect(simulate("2026-12-23T09:00:00Z", 30)).toEqual(["late 2026-12-20T00:30", "late 2026-12-21T00:30"]);
  });

  test("an edited time: a run of the old time today does not hide the new time today", () => {
    now = new Date("2026-12-19T15:00:00Z");
    // The time was 08:00 and ran today; the person then moved it to 20:00.
    schedules({ id: "daily", name: "Daily", at: "20:00", prompt: "Go." });
    states({ daily: { firstSeen: "2026-12-01T08:00", lastFired: "2026-12-19T08:00", announced: null } });
    migrate();
    expect(simulate("2026-12-20T09:00:00Z")).toEqual(["daily 2026-12-19T20:00"]);
  });

  test("a slot that ran today does not run again", () => {
    now = new Date("2026-12-19T08:20:00Z");
    schedules({ id: "daily", name: "Daily", at: "08:00", prompt: "Go." });
    states({ daily: { firstSeen: "2026-12-01T08:00", lastFired: "2026-12-19T08:00", announced: null } });
    migrate();
    expect(simulate("2026-12-20T09:00:00Z")).toEqual(["daily 2026-12-20T08:00"]);
  });

  test("a slot of today that did not run yet still runs in its window", () => {
    now = new Date("2026-12-19T08:20:00Z");
    schedules({ id: "daily", name: "Daily", at: "08:00", prompt: "Go." });
    states({ daily: { firstSeen: "2026-12-01T08:00", lastFired: "2026-12-18T08:00", announced: null } });
    migrate();
    expect(simulate("2026-12-19T09:30:00Z")).toEqual(["daily 2026-12-19T08:20"]);
  });

  test("with no state file, the latest slot before now counts as run", () => {
    now = new Date("2026-12-19T08:20:00Z");
    schedules({ id: "daily", name: "Daily", at: "08:00", prompt: "Go." });
    migrate();
    expect(simulate("2026-12-19T09:30:00Z")).toEqual([]);
  });

  test("late at night: the window crosses midnight, in the person's zone", () => {
    zone = "Europe/Madrid";
    mkdirSync(join(vault, ".eva", "settings"), { recursive: true });
    writeFileSync(join(vault, ".eva", "settings", "settings.json"), JSON.stringify({ timeZone: zone }));
    // 23:30 in Madrid.
    now = new Date("2026-12-19T22:30:00Z");
    schedules({ id: "late", name: "Late", at: "23:50", prompt: "Go." });
    states({ late: { firstSeen: "2026-12-01T08:00", lastFired: "2026-12-18T23:50", announced: null } });
    migrate();
    expect(simulate("2026-12-21T00:00:00Z")).toEqual(["late 2026-12-19T23:50", "late 2026-12-20T23:50"]);
  });

  test("late at night: a round after midnight still runs it once", () => {
    zone = "Europe/Madrid";
    mkdirSync(join(vault, ".eva", "settings"), { recursive: true });
    writeFileSync(join(vault, ".eva", "settings", "settings.json"), JSON.stringify({ timeZone: zone }));
    now = new Date("2026-12-19T22:30:00Z");
    schedules({ id: "late", name: "Late", at: "23:50", prompt: "Go." });
    states({ late: { firstSeen: "2026-12-01T08:00", lastFired: "2026-12-18T23:50", announced: null } });
    migrate();
    // Rounds each 30 minutes: 23:30 is before the window, 00:00 is its edge, 00:30 is in its second half.
    expect(simulate("2026-12-21T00:00:00Z", 30)).toEqual(["late 2026-12-20T00:30", "late 2026-12-21T00:30"]);
  });

  test("a [[done]] end and a schedule that is off never run", () => {
    schedules(
      { id: "ended", name: "Ended", at: "12:45", prompt: "Go.", enabled: false },
      { id: "off", name: "Off", at: "12:45", prompt: "Go.", enabled: false },
    );
    states({
      ended: {
        firstSeen: "2026-12-01T08:00",
        lastFired: "2026-12-10T12:45",
        done: "2026-12-10T12:45",
        announced: null,
      },
    });
    migrate();
    expect(thingFile("Ended")).toContain("finishDate: 2026-12-10T12:45:00+00:00");
    expect(
      things()
        .list()
        .things.map(({ thing }) => thing.id),
    ).toEqual(["off"]);
    expect(simulate("2026-12-21T09:00:00Z")).toEqual([]);
  });
});
