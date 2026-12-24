import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createHomeFolders,
  homePaths,
  instanceHome,
  saveConfig,
  type HomePaths,
  saveSecrets,
} from "../../../../src/core/settings/home.ts";
import { loadSettings } from "../../../../src/core/settings/settings.ts";
import { runCli, type CliWiring } from "../../../../src/frontends/cli/commands.ts";
import { exitCodes } from "../../../../src/shared/exit-codes.ts";
import { fakeHost, type FakeHost } from "../../../support/fake-host.ts";

let root: string;
let vault: string;
let paths: HomePaths;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "eva-things-command-"));
  vault = join(root, "vault");
  mkdirSync(vault);
  paths = homePaths(instanceHome(root, "test"));
  createHomeFolders(paths);
  writeFileSync(paths.config, "{}\n");
  saveConfig(paths, { ...loadSettings(paths).config, vaultPath: vault, timeZone: "UTC" });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const noWiring: CliWiring = {
  serve: () => Promise.reject(new Error("serve is not part of this test")),
  startLongProcess: () => {
    throw new Error("not part of this test");
  },
  startLineProcess: () => {
    throw new Error("not part of this test");
  },
  shellSandbox: () => Promise.reject(new Error("not part of this test")),
};

interface Result {
  readonly code: number;
  readonly output: string;
  readonly errors: string;
}

async function things(...argv: string[]): Promise<Result> {
  return thingsOn(fakeHost(), ...argv);
}

async function thingsOn(host: FakeHost, ...argv: string[]): Promise<Result> {
  const inRoot = { ...host, environment: { ...host.environment, XDG_CONFIG_HOME: root, APPDATA: root } };
  const code = await runCli(["--instance", "test", "things", ...argv], inRoot, noWiring);
  return { code, output: host.output.join(""), errors: host.errors.join("") };
}

async function json(...argv: string[]): Promise<Record<string, unknown>> {
  const result = await things(...argv, "--json");
  expect(result.errors).toBe("");
  return JSON.parse(result.output) as Record<string, unknown>;
}

const read = (path: string): string => readFileSync(join(vault, path), "utf-8");

/** The day [days] from today, in UTC, the zone of this test. */
function dayFromToday(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

interface ThingJson {
  readonly id: string;
  readonly path: string;
  readonly name: string;
  readonly needs: readonly string[];
  readonly completion: string;
  readonly deleted: boolean;
  readonly active: boolean;
}

const thingOf = (body: Record<string, unknown>): ThingJson => body["thing"] as ThingJson;

describe("eva things (#1411)", () => {
  test("creates a Thing in a project, sets its fields, completes, rejects and deletes it", async () => {
    const project = "Projects/2026-01-01-0000-example-app";
    mkdirSync(join(vault, project), { recursive: true });
    const created = thingOf(
      await json(
        "add",
        "--name",
        "Write the plan",
        "--folder",
        project,
        "--importance",
        "critical",
        "--duration-min",
        "15m",
        "--duration-max",
        "1h",
        "--finish",
        "2027-01-31",
        "--repetitions",
        "2",
        "--repetitions-unit",
        "week",
        "--schedule",
        "mon-fri 09:00-17:00",
        "--description",
        "The first draft.",
      ),
    );
    expect(created.path).toBe(`${project}/Write the plan.thing.md`);
    const text = read(created.path);
    for (const part of [
      "importance: critical",
      "durationMin: 15m",
      "durationMax: 1h",
      "repetitionsUnit: week",
      "finishDate: 2027-01-31",
    ])
      expect(text).toContain(part);
    expect(text).toContain("The first draft.");

    const edited = thingOf(await json("edit", created.id, "--name", "Write the final plan", "--clear", "finish"));
    expect(edited.path).toBe(`${project}/Write the final plan.thing.md`);
    expect(read(edited.path)).not.toContain("finishDate");

    expect(thingOf(await json("complete", created.id)).completion).not.toBe("notStarted");
    expect(read(edited.path)).toContain("completionDates:");

    await json("reject", created.id);
    expect(read(edited.path)).toContain("lastRejection:");

    expect(thingOf(await json("delete", created.id)).deleted).toBe(true);
    expect(read(edited.path)).toContain("deletionDate:");
    expect(thingOf(await json("restore", created.id)).deleted).toBe(false);
  });

  test("a rejection because it rains adds that Need to the Thing, and to the list as not met", async () => {
    const created = thingOf(await json("add", "--name", "Walk the dog"));
    const rejected = thingOf(await json("reject", created.id, "--need", "No rain"));
    expect(rejected.needs).toEqual(["No rain"]);
    expect(read("Life/Things/Needs.md")).toContain("No rain");
    const session = (await json("session")) as { session: { unmetNeeds: string[] } };
    expect(session.session.unmetNeeds).toEqual(["No rain"]);
    expect((await things("show", created.id)).output).toContain("state: blocked (recentRejection; needs No rain)");
  });

  test("a session starts, picks one Thing, and ends", async () => {
    await json("add", "--name", "Only one", "--duration-max", "10m");
    const picked = (await json("session", "start", "1h")) as { thing: ThingJson | null; reason: string };
    expect(picked.reason).toBe("picked");
    expect(picked.thing?.name).toBe("Only one");
    expect(picked.thing?.active).toBe(true);
    expect(read("Life/Things/Session.md")).toContain("sessionDuration: 1h");
    const ended = (await json("session", "end", "--not-finished")) as { active: unknown };
    expect(ended.active).toBeNull();
  });

  test("the session takes the Needs that the person does not meet", async () => {
    await json("needs", "add", "At home", "I am at home.");
    const changed = (await json(
      "session",
      "change",
      "--unmet-need",
      "at home",
      "--minimum-importance",
      "desirable",
    )) as {
      session: { unmetNeeds: string[]; minimumImportance: number };
    };
    expect(changed.session.unmetNeeds).toEqual(["At home"]);
    expect(changed.session.minimumImportance).toBeCloseTo(1 / 3);
    const met = (await json("session", "change", "--met-need", "At home")) as { session: { unmetNeeds: string[] } };
    expect(met.session.unmetNeeds).toEqual([]);
  });

  test("due-soon shows a Thing with 8 days left and hides one with 7", async () => {
    // The command reads the real clock: a test that runs across midnight in UTC would count from another day.
    const today = dayFromToday(0);
    await json("add", "--name", "Eight", "--finish", dayFromToday(8));
    await json("add", "--name", "Seven", "--finish", dayFromToday(7));
    await json("add", "--name", "Starts tomorrow", "--start", dayFromToday(1), "--finish", dayFromToday(30));
    const due = (await json("due-soon")) as { things: { daysLeft: number; thing: ThingJson }[] };
    expect(due.things.map((item) => [item.thing.name, item.daysLeft])).toEqual([["Eight", 8]]);
    if (dayFromToday(0) !== today) return;
    expect((await things("due-soon")).output).toContain("8 days left  ");
  });

  test("due-soon says 1 day, not 1 days, before and after the finish (#1514)", async () => {
    const today = dayFromToday(0);
    await json("add", "--name", "Yesterday", "--finish", dayFromToday(-1));
    await json("add", "--name", "Before", "--finish", dayFromToday(-3));
    const { output } = await things("due-soon");
    if (dayFromToday(0) !== today) return;
    expect(output).toContain("1 day late  ");
    expect(output).toContain("3 days late  ");
  });

  test("next says how many Things wait for a Need, for one and for two (#1514)", async () => {
    await json("needs", "add", "At home", "I am at home.");
    await json("add", "--name", "One", "--need", "At home");
    await json("session", "start", "1h");
    await json("session", "change", "--unmet-need", "At home");
    expect((await things("next")).output).toContain("1 Thing waits for a Need that is not met now.");
    await json("add", "--name", "Two", "--need", "At home");
    expect((await things("next")).output).toContain("2 Things wait for a Need that is not met now.");
  });

  test("list hides a finished Thing, and --state shows it", async () => {
    const created = thingOf(await json("add", "--name", "Once"));
    await json("complete", created.id);
    expect(((await json("list")) as { things: unknown[] }).things).toEqual([]);
    expect(((await json("list", "--state", "fully-finished")) as { things: unknown[] }).things).toHaveLength(1);
  });

  test("a missing Thing and a bad value give their code, and change nothing", async () => {
    const missing = await things("show", "no-such-id", "--json");
    expect(missing.code).toBe(exitCodes.crash);
    expect(JSON.parse(missing.errors)).toEqual({
      error: { code: "thing_not_found", message: 'No Thing has the id or the path "no-such-id".' },
    });
    const bad = await things("add", "--name", "Odd", "--duration-max", "10", "--json");
    expect(bad.code).toBe(exitCodes.badConfig);
    expect((JSON.parse(bad.errors) as { error: { code: string } }).error.code).toBe("usage");
    expect(readdirSync(vault)).toEqual([]);
  });

  test("prints its own help", async () => {
    const help = await things("--help");
    expect(help.code).toBe(exitCodes.clean);
    expect(help.output).toContain("eva things <command>");
  });

  test("a bad value of session change writes nothing, also after a good one", async () => {
    const bad = await things("session", "change", "--unmet-need", "Rain", "--minimum-importance", "bogus");
    expect(bad.code).toBe(exitCodes.badConfig);
    expect(readdirSync(vault)).toEqual([]);
  });

  test("--prefer-folder finds a folder written with a slash at its end", async () => {
    await json("session", "change", "--avoid-folder", "Life/Things/");
    const preferred = (await json("session", "change", "--prefer-folder", "Life/Things/")) as {
      session: { avoidedFolders: string[] };
    };
    expect(preferred.session.avoidedFolders).toEqual([]);
  });

  test("refuses a minimum duration above the maximum", async () => {
    const result = await things("add", "--name", "Odd", "--duration-min", "1h", "--duration-max", "1m");
    expect(result.code).toBe(exitCodes.badConfig);
    expect(result.errors).toContain("The minimum duration must not be longer than the maximum.");
  });

  test("two options on one Thing give one dependency, the last one", async () => {
    const first = thingOf(await json("add", "--name", "First"));
    const second = thingOf(
      await json("add", "--name", "Second", "--depends-on", first.id, "--depends-on-fully", first.id),
    );
    const shown = (await json("show", second.id)) as { thing: { dependencies: { completionCriteria: string }[] } };
    expect(shown.thing.dependencies.map((dependency) => dependency.completionCriteria)).toEqual(["fullyFinished"]);
  });

  test("needs edit and needs remove refuse a Need that the list does not have", async () => {
    expect((await things("needs", "edit", "Rain", "It rains.")).code).toBe(exitCodes.badConfig);
    expect((await things("needs", "remove", "Rain")).code).toBe(exitCodes.badConfig);
    expect(readdirSync(vault)).toEqual([]);
  });

  test("sorted --time shows the state of each Thing for that time", async () => {
    await json("add", "--name", "Long", "--duration-min", "1h", "--duration-max", "1h");
    await json("session", "start", "10m");
    const sorted = (await json("sorted", "--time", "2h")) as { things: { name: string; state: string }[] };
    expect(sorted.things.map((thing) => [thing.name, thing.state])).toEqual([["Long", "ready"]]);
  });

  test("a usage error prints JSON when the command asks for it", async () => {
    const result = await things("list", "--bogus", "--json");
    expect(result.code).toBe(exitCodes.badConfig);
    expect((JSON.parse(result.errors) as { error: { code: string } }).error.code).toBe("usage");
  });

  test("a refused folder in session change writes nothing, also not the Needs before it", async () => {
    const result = await things("session", "change", "--unmet-need", "Car", "--avoid-folder", "../out");
    expect(result.code).toBe(exitCodes.crash);
    expect(readdirSync(vault)).toEqual([]);
  });

  test("--prefer-folder finds a folder written with a slash in front", async () => {
    await json("session", "change", "--avoid-folder", "Work");
    const preferred = (await json("session", "change", "--prefer-folder", "/Work")) as {
      session: { avoidedFolders: string[] };
    };
    expect(preferred.session.avoidedFolders).toEqual([]);
  });

  test("the duration check runs only when a duration changes", async () => {
    mkdirSync(join(vault, "Life", "Things"), { recursive: true });
    writeFileSync(join(vault, "Life", "Things", "Odd.thing.md"), "---\ndurationMin: 2h\ndurationMax: 1m\n---\n");
    expect((await things("edit", "Life/Things/Odd.thing.md", "--description", "Fixed later.")).code).toBe(
      exitCodes.clean,
    );
    expect((await things("edit", "Life/Things/Odd.thing.md", "--duration-min", "3h")).code).toBe(exitCodes.badConfig);
  });

  test("active, next, move, uncomplete and snapshot, in text and in JSON", async () => {
    const first = thingOf(await json("add", "--name", "First"));
    const second = thingOf(await json("add", "--name", "Second", "--depends-on", first.id));
    expect((await things("active")).output).toContain("No Thing is active.");
    expect(thingOf(await json("active", "--set", second.id)).active).toBe(true);
    expect((await json("active", "--clear"))["thing"]).toBeNull();
    expect(((await json("next")) as { reason: string }).reason).toBe("noSessionTime");
    expect((await things("next")).output).toContain("No session time is left.");
    await json("session", "start", "1h");
    expect(thingOf(await json("next", "--avoid", second.id)).name).toBe("First");
    mkdirSync(join(vault, "Life", "Cases", "Example"), { recursive: true });
    expect(thingOf(await json("move", first.id, "--to", "Life/Cases/Example")).path).toBe(
      "Life/Cases/Example/First.thing.md",
    );
    await json("complete", first.id, "--at", "2026-01-02");
    await json("complete", first.id);
    expect((await things("uncomplete", first.id, "--at", "2025-01-01")).code).toBe(exitCodes.badConfig);
    await json("uncomplete", first.id);
    await json("uncomplete", first.id, "--at", "2026-01-02T00:00:00Z");
    expect((await things("uncomplete", first.id)).errors).toContain("no completion to remove");
    await json("edit", second.id, "--remove-dependency", first.id, "--remove-dependency", "gone-id");
    const snapshot = (await json("snapshot")) as { zone: string; things: unknown[]; session: unknown };
    expect(snapshot.zone).toBe("UTC");
    expect(snapshot.things).toHaveLength(2);
    const text = await things("snapshot");
    expect(JSON.parse(text.output)).toMatchObject({ zone: "UTC" });
    for (const argv of [["list"], ["show", second.id], ["sorted"], ["session"], ["needs"], ["due-soon"]])
      expect((await things(...argv)).code).toBe(exitCodes.clean);
    expect((await things("show", second.id)).output).toContain("Second");
    expect((await things("needs")).output).toContain("No Need yet.");
    expect((await things("due-soon")).output).toContain("No Thing is due soon.");
  });

  test("each bad value is a usage error that changes nothing", async () => {
    const created = thingOf(await json("add", "--name", "Plain"));
    const before = read(created.path);
    for (const argv of [
      ["list", "--state", "odd"],
      ["edit", created.id, "--start", "tomorrow"],
      ["edit", created.id, "--wait", "x"],
      ["edit", created.id, "--wait-unit", "fortnight"],
      ["edit", created.id, "--schedule", "funday 09:00-10:00"],
      ["edit", created.id, "--clear", "colour"],
      ["edit", created.id, "--importance", "huge"],
      ["edit", created.id],
      ["move", created.id],
      ["active", "--set", created.id, "--clear"],
      ["complete", created.id, "--at", "2999-01-01"],
      ["session", "change"],
      ["session", "change", "--avoidance", "never"],
      ["session", "change", "--short-first", "--no-short-first"],
      ["add", "--folder", "Life"],
    ])
      expect([argv, (await things(...argv)).code]).toEqual([argv, exitCodes.badConfig]);
    expect(read(created.path)).toBe(before);
  });

  test("says so when no vault is set up", async () => {
    saveConfig(paths, { ...loadSettings(paths).config, vaultPath: null });
    const result = await things("list", "--json");
    expect(result.code).toBe(exitCodes.badConfig);
    expect(JSON.parse(result.errors)).toMatchObject({ error: { code: "no_vault" } });
  });
});

describe("eva things --eva (#1417)", () => {
  interface EvaThingJson extends ThingJson {
    readonly evaWork: {
      model: string | null;
      enabled: boolean;
      text: string | null;
      file: string | null;
      standard: string | null;
    } | null;
  }

  test("adds, lists, edits and clears a Thing of Eva in .eva/Things, with the fields of Eva's work", async () => {
    const added = (await json(
      "add",
      "--eva",
      "--name",
      "Mail",
      "--description",
      "Check the mail.",
      "--model",
      "haiku",
      "--text",
      "Hi.",
      "--file",
      "Notes/a.md",
      "--enabled",
      "false",
    )) as { thing: EvaThingJson };
    expect(added.thing.path).toBe(".eva/Things/Mail.thing.md");
    expect(added.thing.evaWork).toEqual({
      model: "haiku",
      enabled: false,
      text: "Hi.",
      file: "Notes/a.md",
      standard: null,
    });
    expect(read(".eva/Things/Mail.thing.md")).toContain("enabled: false");

    const listed = (await json("list", "--eva")) as { things: EvaThingJson[] };
    expect(listed.things.map((thing) => thing.name)).toEqual(["Mail"]);
    // The person's list never shows Eva's work.
    expect(((await json("list")) as { things: unknown[] }).things).toEqual([]);

    const edited = (await json("edit", added.thing.id, "--eva", "--enabled", "true", "--clear", "model,text")) as {
      thing: EvaThingJson;
    };
    expect(edited.thing.evaWork).toEqual({
      model: null,
      enabled: true,
      text: null,
      file: "Notes/a.md",
      standard: null,
    });
    const shown = (await json("--eva", "show", ".eva/Things/Mail.thing.md")) as { thing: EvaThingJson };
    expect(shown.thing.evaWork?.file).toBe("Notes/a.md");
  });

  test("the fields of Eva's work need --eva, and a bad value changes nothing", async () => {
    const person = await things("add", "--name", "Paint", "--model", "haiku");
    expect(person.code).toBe(exitCodes.badConfig);
    expect(person.errors).toContain("--eva");
    expect(readdirSync(vault)).toEqual([]);
    expect((await things("add", "--eva", "--name", "Mail", "--enabled", "maybe")).errors).toContain("--enabled");
    expect((await things("add", "--eva", "--name", "Mail", "--model", "bigger")).errors).toContain("model");
    expect((await things("edit", "x", "--clear", "model")).errors).toContain("--eva");
    expect(readdirSync(vault)).toEqual([]);
  });

  test("a Thing of the person is not one of Eva's", async () => {
    await things("add", "--name", "Paint");
    expect((await things("show", "Life/Things/Paint.thing.md", "--eva")).code).toBe(exitCodes.crash);
  });
});

describe("eva things import (#1416)", () => {
  const outside = (id: string, groupId: string, groupName: string, name: string): Record<string, unknown> => ({
    id,
    groupId,
    groupName,
    name,
    description: null,
    importance: 2 / 3,
    durationMinimumMinutes: 0,
    durationMaximumMinutes: 5,
    deleted: false,
    dependencies: [],
    needs: [],
    startDate: null,
    finishDate: null,
    weeklySchedule: [],
    frequency: { repetitions: 1, repetitionsUnit: "total", wait: 0, waitUnit: "day" },
    completionDates: [],
    lastRejection: null,
  });

  function file(name: string, value: unknown): string {
    const path = join(root, name);
    writeFileSync(path, JSON.stringify(value));
    return path;
  }

  test("a dry run, a run and a second run, then the check", async () => {
    const list = file("list.json", {
      things: [outside("t1", "g1", "Home", "Water the plants"), outside("t2", "g2", "Work", "Send the report")],
    });
    const dry = await json("import", list, "--folder", "Work=Work", "--dry-run");
    expect(dry["groups"]).toEqual([
      { id: "g1", name: "Home", folder: "Life/Things", create: 1, skip: 0 },
      { id: "g2", name: "Work", folder: "Work", create: 1, skip: 0 },
    ]);
    expect(readdirSync(vault)).toEqual([]);
    const settings = file("settings.json", {
      settings: {
        session: { start: new Date().toISOString(), durationMinutes: 60, remainingMinutes: 60 },
        avoidedGroups: [],
        groupAvoidance: "deprioritize",
        unmetNeeds: [],
        minimumImportance: "negligible",
        startSessionWithShortTask: true,
      },
    });
    const active = file("active.json", { thing: null, activeSince: null });
    const first = await json("import", list, "--folder", "g2=Work", "--settings", settings, "--active", active);
    expect((first["created"] as unknown[]).length).toBe(2);
    expect(first["session"]).toBe(true);
    expect(readdirSync(join(vault, "Work"))).toEqual(["Send the report.thing.md"]);
    const second = await json("import", list, "--folder", "g2=Work");
    expect(second["created"]).toEqual([]);

    const eva = (await json("next")) as { thing: { id: string } };
    const same = file("next.json", {
      thing: outside(eva.thing.id, "g1", "Home", "x"),
      reason: null,
      availableMinutes: 60,
    });
    expect((await json("import-check", same))["same"]).toBe(true);
    const other = eva.thing.id === "t1" ? "t2" : "t1";
    const different = file("next2.json", {
      thing: outside(other, "g1", "Home", "x"),
      reason: null,
      availableMinutes: 60,
    });
    const check = await json("import-check", different);
    expect(check["same"]).toBe(false);
    expect((check["outside"] as { id: string }).id).toBe(other);
  });

  test("a folder option without = and a file that is not JSON are usage errors", async () => {
    const list = file("list.json", { things: [] });
    expect((await things("import", list, "--folder", "Work")).code).toBe(exitCodes.badConfig);
    const bad = join(root, "bad.json");
    writeFileSync(bad, "not json");
    const result = await things("import", bad, "--json");
    expect(result.code).toBe(exitCodes.badConfig);
    expect(JSON.parse(result.errors)).toMatchObject({ error: { code: "usage" } });
    expect((await things("import", join(root, "missing.json"))).code).toBe(exitCodes.badConfig);
  });

  test("a list that is not the outside JSON is thing_invalid", async () => {
    const result = await things("import", file("odd.json", { groups: [] }), "--json");
    expect(JSON.parse(result.errors)).toMatchObject({ error: { code: "thing_invalid" } });
  });
  test("an import with a Thing that failed exits with an error, and lists it", async () => {
    const list = file("list.json", {
      things: [outside("path:odd", "g1", "Home", "Odd id"), outside("ok", "g1", "Home", "Fine")],
    });
    const result = await things("import", list, "--json");
    expect(result.code).toBe(exitCodes.crash);
    const output = JSON.parse(result.output) as { created: unknown[]; failed: { id: string }[] };
    expect(output.created).toHaveLength(1);
    expect(output.failed.map(({ id }) => id)).toEqual(["path:odd"]);
  });
});

describe("with Eva running on this machine (#1426)", () => {
  interface Notice {
    readonly authorization: string | null;
    readonly body: { readonly paths: readonly string[] };
  }
  let notices: Notice[];
  let eva: ReturnType<typeof Bun.serve>;
  const running = (): FakeHost => fakeHost({ isProcessAlive: () => true });

  beforeEach(() => {
    notices = [];
    eva = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        if (new URL(request.url).pathname !== "/api/things/changed") return new Response(null, { status: 404 });
        notices.push({
          authorization: request.headers.get("authorization"),
          body: (await request.json()) as Notice["body"],
        });
        return Response.json({}, { status: 202 });
      },
    });
    saveConfig(paths, { ...loadSettings(paths).config, port: eva.port ?? 0 });
    saveSecrets(paths, { localApiToken: "running-token" });
    writeFileSync(paths.lock, `${String(process.pid)}\n\nheartbeat\n`);
  });

  afterEach(async () => {
    await eva.stop(true);
  });

  test("a change tells Eva which Things it wrote, and the output stays the same", async () => {
    const quiet = await things("add", "--name", "Paint", "--json");
    const told = await thingsOn(running(), "add", "--name", "Call", "--json");
    expect(told.code).toBe(exitCodes.clean);
    expect(Object.keys(JSON.parse(told.output) as object)).toEqual(Object.keys(JSON.parse(quiet.output) as object));
    expect(notices).toEqual([
      { authorization: "Bearer running-token", body: { paths: ["Life/Things/Call.thing.md"] } },
    ]);
  });

  test("a change of the session tells Eva too", async () => {
    await thingsOn(running(), "session", "start", "1h", "--json");
    // The session is no Thing file, but the pages show it.
    expect(notices.map((notice) => notice.body)).toEqual([{ paths: [] }]);
  });

  test("a read tells Eva nothing", async () => {
    await thingsOn(running(), "list", "--json");
    expect(notices).toEqual([]);
  });

  test("an Eva that does not answer changes nothing in the output", async () => {
    await eva.stop(true);
    const told = await thingsOn(running(), "add", "--name", "Call");
    expect(told.code).toBe(exitCodes.clean);
    expect(told.errors).toBe("");
  });
});
