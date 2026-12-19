import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homePaths, type HomePaths } from "../../../../src/core/settings/home.ts";
import { runMigrations } from "../../../../src/core/migrations/migration-runner.ts";
import { migrations } from "../../../../src/core/migrations/migrations.ts";
import { standardBriefing } from "../../../../src/core/migrations/standard-briefing.ts";
import { ThingsService } from "../../../../src/core/things/things-service.ts";
import { evaWorkFields } from "../../../../src/core/things/eva-work-runner.ts";

let root: string;
let paths: HomePaths;
let vault: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "eva-standard-briefing-"));
  paths = homePaths(join(root, "home"));
  vault = join(root, "vault");
  mkdirSync(join(vault, ".eva", "Things"), { recursive: true });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const thingPath = (name: string): string => join(vault, ".eva", "Things", `${name}.thing.md`);

function migrate(): { applied: string[]; later: string[] } {
  const now = new Date("2026-12-19T09:00:00Z");
  const result = runMigrations({
    store: "vault",
    migrations: [standardBriefing],
    paths,
    vaultPath: vault,
    version: "6.0.0",
    now: () => now,
  });
  if (result.kind !== "done") throw new Error(`unexpected ${result.kind}: ${JSON.stringify(result)}`);
  return { applied: result.applied, later: result.later };
}

/** Eva's Things at [iso], in UTC. */
function things(iso: string): ThingsService {
  return new ThingsService({
    vaultPath: vault,
    owner: "eva",
    clock: { now: () => new Date(iso) },
    timeZone: () => "UTC",
  });
}

test("a vault with no briefing gets the standard briefing at 06:30, every day", () => {
  expect(migrate().applied).toEqual([standardBriefing.id]);
  const service = things("2026-12-20T06:35:00Z");
  const briefing = service.get("morning");
  expect(briefing.path).toBe(".eva/Things/Morning briefing.thing.md");
  expect(briefing.thing.description ?? "").toBe("");
  expect(evaWorkFields(service.header("morning"))).toEqual({
    model: "sonnet",
    enabled: true,
    text: null,
    file: null,
    standard: "morning-briefing",
  });
  // Ready in its window, and not before or after it.
  expect(service.nextReady()?.thing.id).toBe("morning");
  expect(things("2026-12-20T06:20:00Z").nextReady()).toBeNull();
  expect(things("2026-12-20T07:40:00Z").nextReady()).toBeNull();
});

test("a Thing of Eva with the id morning keeps its time and gets the standard prompt", () => {
  const header = [
    "id: morning",
    "repetitions: 1",
    "repetitionsUnit: anyTime",
    "wait: 22",
    "waitUnit: hour",
    "weeklySchedule:",
    "  - timeFrame: { start: '07:59', end: '09:00' }",
    "    monday: true",
    "model: opus",
  ].join("\n");
  writeFileSync(thingPath("Morning"), `---\n${header}\n---\n\nMy own long prompt.\n`);
  migrate();
  const text = readFileSync(thingPath("Morning"), "utf-8");
  expect(text).toStartWith(`---\n${header}\nstandard: morning-briefing\n---\n`);
  expect(text).not.toContain("My own long prompt.");
  expect(existsSync(thingPath("Morning briefing"))).toBe(false);
  // Its own time still holds: Monday 2026-12-21 at 08:00, and not at the standard time.
  expect(things("2026-12-21T08:00:00Z").nextReady()?.thing.id).toBe("morning");
  expect(things("2026-12-21T06:35:00Z").nextReady()).toBeNull();
});

test("a briefing with a first line of spaces and Windows line ends is found", () => {
  writeFileSync(thingPath("Morning"), "\uFEFF--- \r\nid: morning\r\n---\r\n\r\nMine.\r\n");
  migrate();
  expect(readFileSync(thingPath("Morning"), "utf-8")).toBe("---\nid: morning\nstandard: morning-briefing\n---\n");
  expect(existsSync(thingPath("Morning briefing"))).toBe(false);
});

test("a briefing whose header YAML cannot read waits for its repair", () => {
  writeFileSync(thingPath("Morning"), "---\nid: morning\nwait: [\n---\n\nMine.\n");
  expect(migrate().later).toEqual([standardBriefing.id]);
  expect(existsSync(thingPath("Morning briefing"))).toBe(false);
});

test("another Thing named Morning briefing keeps its file", () => {
  writeFileSync(thingPath("Morning briefing"), "---\nid: mine\n---\n\nMine.\n");
  migrate();
  expect(readFileSync(thingPath("Morning briefing"), "utf-8")).toContain("Mine.");
  expect(things("2026-12-20T06:35:00Z").get("morning").path).toBe(".eva/Things/Morning briefing (2).thing.md");
});

test("it waits while the schedules are not Things yet", () => {
  writeFileSync(join(vault, ".eva", "schedules.json"), JSON.stringify({ version: 1, schedules: [] }));
  expect(migrate().later).toEqual([standardBriefing.id]);
  expect(existsSync(thingPath("Morning briefing"))).toBe(false);
});

test("it runs after the schedules become Things", () => {
  const ids = migrations.map((migration) => migration.id).sort();
  expect(ids.indexOf(standardBriefing.id)).toBeGreaterThan(ids.indexOf("2026-12-19-schedules-to-eva-work"));
});
