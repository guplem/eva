import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { api, call, eva, headers, json, useLocalApiFixture } from "../../../support/local-api-fixture.ts";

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

describe("the routes of Eva's work (#1417)", () => {
  interface EvaDetails {
    thing: { name: string; path: string; evaWork: unknown };
    version: string;
  }

  test("owner=eva creates, lists, shows and edits a Thing of Eva in .eva/Things", async () => {
    const created = await json<EvaDetails>(
      await change({
        action: "create",
        owner: "eva",
        name: "Mail",
        form: { description: "Check the mail.", model: "haiku", text: "Hello." },
      }),
    );
    expect(created.thing).toMatchObject({
      name: "Mail",
      path: ".eva/Things/Mail.thing.md",
      evaWork: { model: "haiku", enabled: true, text: "Hello.", file: null },
    });

    const list = await json<{ things: { name: string; evaWork: unknown }[] }>(await call("/api/things?owner=eva"));
    expect(list.things.map((thing) => [thing.name, thing.evaWork])).toEqual([["Mail", created.thing.evaWork]]);
    // The person's list never shows Eva's work.
    expect((await call("/api/things?folder=.eva/Things")).status).toBe(400);

    const shown = await json<EvaDetails>(
      await call(`/api/things/thing?owner=eva&ref=${encodeURIComponent(created.thing.path)}`),
    );
    expect(shown.version).toBe(created.version);
    const off = await json<EvaDetails>(
      await change({
        action: "edit",
        owner: "eva",
        reference: created.thing.path,
        version: shown.version,
        form: { enabled: false },
      }),
    );
    expect(off.thing.evaWork).toMatchObject({ enabled: false });
  });

  test("the person's Things take no field of Eva's work, and an unknown owner is refused", async () => {
    await change({ action: "create", name: "Paint", folder, form: {} });
    const wrong = await change({ action: "edit", reference: `${folder}/Paint.thing.md`, form: { model: "haiku" } });
    expect(wrong.status).toBe(400);
    expect(await json(wrong)).toMatchObject({ code: "thing_invalid" });
    expect((await call("/api/things?owner=robot")).status).toBe(400);
    expect((await change({ action: "delete", owner: "robot", reference: "x" })).status).toBe(400);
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

describe("a change from eva things (#1426)", () => {
  async function openPage(path: string): Promise<{ events: unknown[]; socket: WebSocket }> {
    const events: unknown[] = [];
    const socket = new WebSocket(`${api.url.replace("http", "ws")}${path}`, {
      headers: headers(),
    } as unknown as string[]);
    socket.addEventListener("message", (message) => events.push(JSON.parse(String(message.data))));
    await new Promise<void>((resolve) => socket.addEventListener("open", () => resolve()));
    return { events, socket };
  }

  async function until(condition: () => boolean): Promise<void> {
    for (let tries = 0; tries < 200 && !condition(); tries += 1) await Bun.sleep(10);
  }

  test("reaches each open page, and not the terminal chat", async () => {
    const page = await openPage("/api/events?devices");
    const chat = await openPage("/api/events");
    try {
      const answer = await call("/api/things/changed", {
        method: "POST",
        body: { paths: [`${folder}/Paint.thing.md`] },
      });
      expect(answer.status).toBe(202);
      await until(() => page.events.length > 0);
      expect(page.events).toEqual([{ kind: "things_changed" }]);
      expect(chat.events).toEqual([]);
    } finally {
      page.socket.close();
      chat.socket.close();
    }
  });

  test("a wrong body answers 400", async () => {
    expect((await call("/api/things/changed", { method: "POST", body: { paths: "all" } })).status).toBe(400);
  });
});

describe("GET /api/things/all (#1440)", () => {
  test("lists every Thing of the person, also a loose and a deleted one, with its places", async () => {
    await change({ action: "create", name: "Paint", folder, form: {} });
    await change({ action: "create", name: "Loose", form: {} });
    const deleted = await json<Details>(await change({ action: "create", name: "Gone", form: {} }));
    await change({ action: "delete", reference: deleted.thing.path });
    const all = await json<{ things: { name: string }[]; places: { folder: string }[] }>(await call("/api/things/all"));
    expect(all.things.map((thing) => thing.name).sort()).toEqual(["Gone", "Loose", "Paint"]);
    expect(all.places.map((place) => place.folder)).toEqual(["Life/Things", folder]);
  });
});
