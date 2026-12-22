import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlertCenter } from "../../../../src/core/alerts/alert-center.ts";
import { EvaWork } from "../../../../src/core/things/eva-work.ts";
import { ThingsService } from "../../../../src/core/things/things-service.ts";

const now = (): Date => new Date("2026-10-17T10:00:00Z");
let vault: string;
let passes: number;
let duringRun: boolean[];
let failure: string | null;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-work-"));
  mkdirSync(join(vault, ".eva", "Things"), { recursive: true });
  writeFileSync(join(vault, ".eva", "Things", "Mail.thing.md"), "---\nid: mail\n---\n\nRead the mail.\n");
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
      answerOf: () => ({ text: "Two new mails.", personWrote: false }),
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
