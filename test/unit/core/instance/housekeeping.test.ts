import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Housekeeping } from "../../../../src/core/instance/housekeeping.ts";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-housekeeping-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

test("runs once a day, and waits for the end of a turn in the vault", async () => {
  let now = new Date("2026-10-14T10:30:00Z");
  let turnRuns = true;
  let logCleanups = 0;
  const tasks: Promise<unknown>[] = [];
  const housekeeping = new Housekeeping({
    now: () => now,
    vaultTurnRunning: () => turnRuns,
    removeOldLogs: () => {
      logCleanups++;
    },
    vaultPath: null,
    cacheRoot: join(folder, "tool-caches"),
    workingFolders: () => [],
    inBackground: (_what, task) => {
      tasks.push(task());
    },
  });
  housekeeping.runIfDue();
  expect(logCleanups).toBe(0);
  // The wait does not count as a run, so the next tick tries again.
  turnRuns = false;
  housekeeping.runIfDue();
  expect(logCleanups).toBe(1);
  now = new Date(now.getTime() + 24 * 60 * 60_000 - 1);
  housekeeping.runIfDue();
  expect(logCleanups).toBe(1);
  now = new Date(now.getTime() + 1);
  housekeeping.runIfDue();
  expect(logCleanups).toBe(2);
  await Promise.all(tasks);
  expect(tasks).toHaveLength(2);
});
