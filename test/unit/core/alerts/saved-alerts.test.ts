import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AlertCenter } from "../../../../src/core/alerts/alert-center.ts";
import { openAlertCenter } from "../../../../src/core/alerts/saved-alerts.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";

let folder: string;
let logs: string[];

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-saved-alerts-"));
  logs = [];
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** An alert center as a new start of Eva makes it, over the same state files. */
function open(): AlertCenter {
  return openAlertCenter({
    paths: { hiddenProblems: join(folder, "hidden.json"), notificationHistory: join(folder, "history.json") },
    now: () => new Date("2026-10-17T10:00:00Z"),
    redactor: new Redactor(),
    logger: { log: (_level, message) => logs.push(message) },
  });
}

const problem = { level: "warn", message: "Broke.", resolvedMessage: "Fixed." } as const;

describe("openAlertCenter", () => {
  test("a restart keeps the hidden problems and the history", () => {
    const first = open();
    first.report("telegram", problem);
    first.hide("telegram");
    const second = open();
    second.report("telegram", problem);
    expect(second.isHidden("telegram")).toBe(true);
    expect(second.historyEntries().length).toBeGreaterThan(0);
  });

  test("a state file that Eva cannot write goes to the log, and the alert still comes", () => {
    mkdirSync(join(folder, "hidden.json"));
    mkdirSync(join(folder, "history.json"));
    const alerts = open();
    alerts.report("telegram", problem);
    expect(alerts.hide("telegram")).toBe(true);
    expect(alerts.openAlerts()).toHaveLength(1);
    expect(logs).toContain("Eva could not save the hidden problems.");
    expect(logs).toContain("Eva could not save the notification history.");
  });
});
