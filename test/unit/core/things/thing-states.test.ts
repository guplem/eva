import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { duration } from "../../../../src/core/things/engine/zoned-date.ts";
import type { ThingsOwner } from "../../../../src/core/things/thing-scan.ts";
import { thingFileStates, type ThingFileState } from "../../../../src/core/things/thing-states.ts";
import { ThingsService } from "../../../../src/core/things/things-service.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-thing-states-"));
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

const service = (owner: ThingsOwner): ThingsService =>
  new ThingsService({
    vaultPath: vault,
    owner,
    clock: { now: () => new Date("2026-12-20T09:00:00Z") },
    timeZone: () => "UTC",
  });

function put(path: string, header: string): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true });
  writeFileSync(join(vault, path), `---\n${header}---\n\nA long description.\n`);
}

describe("thingFileStates (#1590)", () => {
  test("gives the state of each Thing file of both owners, and no description", () => {
    const person = service("person");
    person.create({ name: "Open" });
    person.complete(person.create({ name: "Once" }).path);
    person.delete(person.create({ name: "Gone" }).path);
    put("Life/Things/Later.thing.md", "id: later\nstartDate: 2027-01-01\n");
    put(".eva/Things/Mail.thing.md", "id: mail\nenabled: false\n");
    const answer = thingFileStates(person, service("eva"));
    const state = (name: string): ThingFileState | undefined =>
      answer.things.find((thing) => thing.path.endsWith(`/${name}.thing.md`));
    expect(state("Open")).toEqual({
      path: "Life/Things/Open.thing.md",
      state: "ready",
      blockReason: null,
      completion: "notStarted",
      deleted: false,
      unmetNeeds: [],
      off: false,
    });
    expect(state("Once")?.completion).toBe("fullyFinished");
    expect(state("Gone")?.deleted).toBe(true);
    expect(state("Later")?.state).toBe("blocked");
    expect(state("Mail")).toMatchObject({ path: ".eva/Things/Mail.thing.md", off: true });
    expect(answer.sessionMinutesLeft).toBeNull();
  });

  test("names each file that Eva cannot read, and gives the minutes left in the session", () => {
    put("Life/Things/Broken.thing.md", "importance: 5\n");
    put(".eva/Things/Broken too.thing.md", "importance: 5\n");
    const person = service("person");
    person.startSession(duration({ minutes: 30 }));
    const answer = thingFileStates(person, service("eva"));
    expect(answer.broken).toEqual(["Life/Things/Broken.thing.md", ".eva/Things/Broken too.thing.md"]);
    expect(answer.sessionMinutesLeft).toBe(30);
  });
});
