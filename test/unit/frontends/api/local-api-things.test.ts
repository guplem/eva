import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { call, eva, json, useLocalApiFixture } from "../../../support/local-api-fixture.ts";

useLocalApiFixture();

interface Details {
  thing: { name: string; path: string; importance: string | number; completionDates: string[]; deleted: boolean };
  version: string;
}

const folder = "Projects/2026-01-01-1000-example-app";
const change = (body: unknown): Promise<Response> => call("/api/things/change", { method: "POST", body });

describe("Things routes (#1412)", () => {
  test("create, list, show and change a Thing, and the file changes each time", async () => {
    const created = await json<Details>(
      await change({ action: "create", name: "Paint", folder, form: { importance: "critical" } }),
    );
    expect(created.thing).toMatchObject({ name: "Paint", path: `${folder}/Paint.thing.md`, importance: "critical" });
    const file = join(eva.status().vaultPath ?? "", created.thing.path);

    const list = await json<{ things: { name: string }[] }>(
      await call(`/api/things?folder=${encodeURIComponent(folder)}`),
    );
    expect(list.things.map((thing) => thing.name)).toEqual(["Paint"]);

    const shown = await json<Details>(await call(`/api/things/thing?ref=${encodeURIComponent(created.thing.path)}`));
    expect(shown.version).toBe(created.version);

    const edited = await json<Details>(
      await change({
        action: "edit",
        reference: created.thing.path,
        version: shown.version,
        form: { durationMax: "2h" },
      }),
    );
    expect(readFileSync(file, "utf8")).toContain("2h");

    const stale = await change({ action: "complete", reference: created.thing.path, version: shown.version });
    expect(stale.status).toBe(409);
    expect(await json(stale)).toMatchObject({ code: "file_changed" });

    const completed = await json<Details>(
      await change({ action: "complete", reference: created.thing.path, version: edited.version }),
    );
    expect(completed.thing.completionDates.length).toBe(1);
    expect(readFileSync(file, "utf8")).toContain("completionDates");

    // A finished Thing leaves the list, and comes back with the finished ones (D9).
    expect(
      (await json<{ things: unknown[] }>(await call(`/api/things?folder=${encodeURIComponent(folder)}`))).things,
    ).toEqual([]);
    expect(
      (await json<{ things: unknown[] }>(await call(`/api/things?folder=${encodeURIComponent(folder)}&finished=true`)))
        .things.length,
    ).toBe(1);

    const deleted = await json<Details>(await change({ action: "delete", reference: created.thing.path }));
    expect(deleted.thing.deleted).toBe(true);
  });

  test("a wrong value answers 400 with its reason, and an unknown Thing 404", async () => {
    await change({ action: "create", name: "Paint", folder, form: {} });
    const wrong = await change({
      action: "edit",
      reference: `${folder}/Paint.thing.md`,
      form: { durationMin: "soon" },
    });
    expect(wrong.status).toBe(400);
    expect(await json(wrong)).toMatchObject({ code: "thing_invalid" });
    const missing = await call(`/api/things/thing?ref=${encodeURIComponent(`${folder}/Nothing.thing.md`)}`);
    expect(missing.status).toBe(404);
    expect((await change({ action: "fly", reference: "x" })).status).toBe(400);
    expect((await call("/api/things")).status).toBe(400);
  });
});

interface Card {
  running: boolean;
  active: { name: string; path: string } | null;
  next: { reason: string };
  unmetNeeds: string[];
}

const session = (body: unknown): Promise<Response> => call("/api/things/session", { method: "POST", body });

describe("Things session routes (#1413)", () => {
  test("start a session, complete the active Thing, and end the session, with the file in the vault", async () => {
    await change({ action: "create", name: "Paint", folder, form: { importance: "critical" } });
    await change({ action: "create", name: "Sweep", folder, form: {} });
    const before = await json<Card>(await call("/api/things/session"));
    expect(before).toMatchObject({ running: false, active: null, next: { reason: "noSessionTime" } });

    const started = await json<Card>(await session({ action: "start", until: "23:59", unmetNeeds: ["No rain"] }));
    expect(started.running).toBe(true);
    expect(started.active?.name).toBe("Paint");
    expect(started.unmetNeeds).toEqual(["No rain"]);
    const file = join(eva.status().vaultPath ?? "", "Life/Things/Session.md");
    expect(readFileSync(file, "utf8")).toContain("unmetNeeds");

    const next = await json<Card>(
      await session({ action: "thing", change: { action: "complete", reference: started.active?.path } }),
    );
    expect(next.active?.name).toBe("Sweep");

    const ended = await json<Card>(await session({ action: "end", clearActive: true }));
    expect(ended).toMatchObject({ running: false, active: null });
  });

  test("a wrong end answers 400, and an unknown action too", async () => {
    const wrong = await session({ action: "start", until: "soon", unmetNeeds: [] });
    expect(wrong.status).toBe(400);
    expect(await json(wrong)).toMatchObject({ code: "thing_invalid" });
    expect((await session({ action: "fly" })).status).toBe(400);
  });
});
