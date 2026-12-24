import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlertCenter } from "../../../../src/core/alerts/alert-center.ts";
import { EvaWork } from "../../../../src/core/things/eva-work.ts";
import { ThingsService } from "../../../../src/core/things/things-service.ts";

/** The minutes since the first round. */
let clock = 0;
const now = (): Date => new Date(Date.parse("2026-10-17T10:00:00Z") + clock * 60_000);
let vault: string;
let passes: number;
let duringRun: boolean[];
let failure: string | null;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-work-"));
  mkdirSync(join(vault, ".eva", "Things"), { recursive: true });
  writeFileSync(join(vault, ".eva", "Things", "Mail.thing.md"), "---\nid: mail\n---\n\nRead the mail.\n");
  clock = 0;
  passes = 0;
  duringRun = [];
  failure = null;
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function make(vaultPath: string | null = vault): { work: EvaWork; alerts: AlertCenter } {
  const alerts = new AlertCenter({ now });
  const work: EvaWork = new EvaWork({
    vaultPath,
    things:
      vaultPath === null ? null : new ThingsService({ vaultPath, owner: "eva", clock: { now }, timeZone: () => "UTC" }),
    chats: {
      createChat: () => "s1",
      send: () => {
        duringRun.push(work.isRunningThing());
        return Promise.resolve(failure);
      },
      answerOf: () => ({ text: "Two new mails.", personWrote: false, worked: true }),
      endRun: () => undefined,
    },
    now,
    isHub: () => true,
    exclusive: (write) => Promise.resolve().then(write),
    intervalMinutes: () => 10,
    calendarPass: () => {
      passes++;
      return Promise.resolve();
    },
    alerts,
  });
  return { work, alerts };
}

describe("EvaWork", () => {
  test("a round runs the calendar pass and the ready Things, and a front end hears each run", async () => {
    const { work, alerts } = make();
    const heard: string[] = [];
    work.onRun((event) => heard.push(event.kind));
    expect(work.active).toBe(true);
    await work.tick();
    expect(passes).toBe(1);
    expect(duringRun).toEqual([true]);
    expect(work.isRunningThing()).toBe(false);
    expect(heard).toEqual(["eva_work_fired", "eva_work_answered"]);
    expect(alerts.openAlerts()).toEqual([]);
  });

  test("a failed run raises the alert of its Thing", async () => {
    failure = "The engine stopped.";
    const { work, alerts } = make();
    await work.tick();
    expect(alerts.openAlerts().map((alert) => alert.key)).toEqual(["eva_work:mail"]);
  });

  test("the alert of a failed Thing goes once the Thing is off, finished or deleted, and stays while it can run (#1512)", async () => {
    const file = join(vault, ".eva", "Things", "Mail.thing.md");
    const ends: (() => void)[] = [
      () => writeFileSync(file, "---\nid: mail\nenabled: false\n---\n\nRead the mail.\n"),
      () =>
        new ThingsService({ vaultPath: vault, owner: "eva", clock: { now }, timeZone: () => "UTC" }).complete("mail"),
      () => {
        rmSync(file);
      },
    ];
    for (const end of ends) {
      writeFileSync(file, "---\nid: mail\n---\n\nRead the mail.\n");
      const { work, alerts } = make();
      const levels: string[] = [];
      alerts.onAlert((alert) => {
        levels.push(alert.level);
      });
      failure = "The engine stopped.";
      clock = 0;
      await work.tick();
      clock = 10;
      await work.tick();
      expect(alerts.openAlerts().map((alert) => alert.key)).toEqual(["eva_work:mail"]);
      end();
      clock = 20;
      await work.tick();
      expect(alerts.openAlerts()).toEqual([]);
      // Nothing got fixed, so Eva says no "resolved".
      expect(levels).not.toContain("resolved");
    }
  });

  test("a vault upgrade stops the runs, but not the calendar pass", async () => {
    mkdirSync(join(vault, ".git"));
    writeFileSync(join(vault, ".git", "HEAD"), "ref: refs/heads/upgrade-v3\n");
    await make().work.tick();
    expect(passes).toBe(1);
    expect(duringRun).toEqual([]);
  });

  test("an upgrade that opens during a round refuses the write", async () => {
    const { work, alerts } = make();
    work.onRun(() => {
      mkdirSync(join(vault, ".git"), { recursive: true });
      writeFileSync(join(vault, ".git", "HEAD"), "ref: refs/heads/upgrade-v3\n");
    });
    failure = "The engine stopped.";
    await work.tick();
    expect(alerts.openProblems().join()).toContain("A vault upgrade runs now.");
    // Eva could not take back the completion, so the Thing looks finished. Its alert stays, as the work never ran.
    rmSync(join(vault, ".git"), { recursive: true });
    clock = 10;
    await work.tick();
    expect(alerts.openProblems().join()).toContain("A vault upgrade runs now.");
  });

  test("with no vault, nothing runs", async () => {
    const { work } = make(null);
    expect(work.active).toBe(false);
    await work.tick();
    expect(passes).toBe(0);
    expect(work.isRunningThing()).toBe(false);
    work.onRun(() => undefined)();
  });
});
