import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Things } from "../../../../src/core/things/things.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";

let vault: string;
/** The callbacks and the notices, in the order that they came. */
let heard: string[];
let logs: string[];

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-things-"));
  heard = [];
  logs = [];
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function put(path: string, text: string): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true });
  writeFileSync(join(vault, path), text);
}

function make(vaultPath: string | null = vault): Things {
  const things = new Things({
    vaultPath,
    now: () => new Date("2026-10-17T10:00:00Z"),
    timeZone: () => "UTC",
    redact: (text) => text.replaceAll("secret", "****"),
    logger: { log: (level, message) => logs.push(`${level} ${message}`) },
    exclusive: (work) => Promise.resolve().then(work),
    personChanged: (entry) => heard.push(`changed ${entry.path}`),
    reported: (report) => heard.push(`reported ${report.paths.join()}`),
  });
  things.onChanged(() => heard.push("pages"));
  return things;
}

async function codeOf(work: () => unknown): Promise<string> {
  try {
    await work();
  } catch (error) {
    if (isEvaError(error)) return error.code;
    throw error;
  }
  return "no error";
}

const create = { action: "create", name: "Paint", folder: "Life/Things", form: {} } as const;

describe("Things", () => {
  test("a change of the person syncs its event, then the pages hear one notice", async () => {
    const things = make();
    const details = await things.change(create);
    expect(details.thing.name).toBe("Paint");
    expect(heard[0]).toBe("changed Life/Things/Paint.thing.md");
    expect(heard.filter((line) => line === "pages")).toHaveLength(1);
    expect(things.list("Life/Things", false).things.map((thing) => thing.name)).toEqual(["Paint"]);
  });

  test("a change of Eva's own work reaches the pages, and no calendar", async () => {
    const things = make();
    await things.change({ action: "create", name: "Mail", form: {}, owner: "eva" });
    await Promise.resolve();
    expect(new Set(heard)).toEqual(new Set(["pages"]));
    expect(things.list(".eva/Things", false, "eva").things).toHaveLength(1);
    expect(things.person?.owner).toBe("person");
    expect(things.ofEva?.owner).toBe("eva");
  });

  test("a report of eva things reaches the calendar at once, and the pages once", async () => {
    const things = make();
    things.reportChanged({ paths: ["a"] });
    things.reportChanged({ paths: ["b"] });
    expect(heard).toEqual(["reported a", "reported b"]);
    await Promise.resolve();
    expect(heard).toEqual(["reported a", "reported b", "pages"]);
  });

  test("a page that fails stops no other, and a page that left hears nothing", async () => {
    const things = make();
    const leave = things.onChanged(() => heard.push("left"));
    leave();
    things.onChanged(() => {
      throw new Error("closed");
    });
    things.onChanged(() => heard.push("last"));
    things.reportChanged({ paths: [] });
    await Promise.resolve();
    expect(heard).toEqual(["reported ", "pages", "last"]);
    expect(logs).toEqual(["warn A page did not get the change of the Things."]);
  });

  test("the pages never see a secret of a Thing", () => {
    put("Life/Things/Call secret.thing.md", "---\nid: call\n---\n\nThe secret code\n");
    put("Life/Things/Broken.thing.md", "---\nid: broken\nstartDate: secret\n---\n");
    const things = make();
    const answers = [things.list("Life/Things", false), things.search(), things.details("call")];
    expect(things.search().things[0]?.name).toBe("Call ****");
    for (const answer of answers) expect(JSON.stringify({ ...answer, path: "" })).toContain("****");
    expect(things.details("call").thing.name).toBe("Call ****");
  });

  test("the states of the files hide a secret, and a vault that is gone says so (#1590)", async () => {
    put("Life/Things/Call.thing.md", "---\nid: call\nneeds: [secret]\n---\n");
    put("Life/Things/Session.md", "---\nunmetNeeds: [secret]\n---\n");
    const things = make();
    expect(things.fileStates().things).toMatchObject([{ path: "Life/Things/Call.thing.md", unmetNeeds: ["****"] }]);
    expect(await codeOf(() => make(null).fileStates())).toBe("vault_not_found");
  });

  test("a change of the session answers the new card and tells the pages", async () => {
    const things = make();
    const card = await things.changeSession({ action: "start", until: "23:59", unmetNeeds: [] });
    expect(card).toEqual(things.session());
    expect(heard).toEqual(["pages"]);
  });

  test("an open vault upgrade refuses each change", async () => {
    put(".git/HEAD", "ref: refs/heads/upgrade-v3\n");
    const things = make();
    expect(await codeOf(() => things.change(create))).toBe("thing_busy");
    expect(await codeOf(() => things.changeSession({ action: "next" }))).toBe("thing_busy");
    expect(heard).toEqual([]);
  });

  test("with no vault, each read says so", async () => {
    const things = make(null);
    expect(things.person).toBeNull();
    expect(things.ofEva).toBeNull();
    expect(await codeOf(() => things.session())).toBe("vault_not_found");
  });
});
