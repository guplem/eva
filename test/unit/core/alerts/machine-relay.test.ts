import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlertCenter, type AlertProblem } from "../../../../src/core/alerts/alert-center.ts";
import { MachineRelay } from "../../../../src/core/alerts/machine-relay.ts";
import { readMachineReports, writeMachineReport } from "../../../../src/core/alerts/machine-reports.ts";

let vault: string;
let hub: boolean;
let logs: string[];

const problem: AlertProblem = { level: "warn", message: "Broke.", resolvedMessage: "Fixed." };
const now = new Date("2026-10-17T10:00:00Z");

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-machine-relay-"));
  mkdirSync(join(vault, ".git"));
  hub = true;
  logs = [];
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function make(machine = "hub-pc", vaultPath: string | null = vault): { alerts: AlertCenter; relay: MachineRelay } {
  const alerts = new AlertCenter({ now: () => now });
  const relay = new MachineRelay({
    alerts,
    vaultPath,
    machine,
    isHub: () => hub,
    now: () => now,
    logger: { log: (level, message) => logs.push(`${level}: ${message}`) },
  });
  return { alerts, relay };
}

describe("MachineRelay", () => {
  test("with no vault it does nothing", () => {
    const { alerts, relay } = make("hub-pc", null);
    alerts.report("telegram", problem);
    relay.exchange();
    expect(readMachineReports(vault)).toEqual([]);
  });

  test("writes the open problems of this machine, except the ones that every machine raises itself", () => {
    const { alerts, relay } = make();
    for (const key of ["telegram", "vault_sync", "vault_structure", "vault_places", "machine:other:x"])
      alerts.report(key, problem);
    relay.exchange();
    const report = readMachineReports(vault)[0]?.report;
    expect(report?.problems.map((each) => each.key)).toEqual(["telegram"]);
  });

  test("the hub raises the problems of another machine, and reports them resolved once they clear", () => {
    writeMachineReport(vault, { machine: "laptop", version: "1", problems: [{ key: "telegram", ...problem }] }, now);
    const { alerts, relay } = make();
    relay.exchange();
    expect(alerts.openAlerts().map((alert) => alert.key)).toEqual(["machine:laptop:telegram"]);
    writeMachineReport(vault, { machine: "laptop", version: "1", problems: [] }, now);
    relay.exchange();
    expect(alerts.openAlerts()).toEqual([]);
  });

  test("a problem that the person hid or snoozed on another machine is hidden on the hub too", () => {
    const until = "2026-10-18T09:00:00Z";
    writeMachineReport(
      vault,
      {
        machine: "laptop",
        version: "1",
        problems: [
          { key: "hidden", ...problem, hidden: true },
          { key: "snoozed", ...problem, hidden: true, hiddenUntil: until },
          { key: "shown", ...problem },
        ],
      },
      now,
    );
    const { alerts, relay } = make();
    relay.exchange();
    expect(alerts.isHidden("machine:laptop:hidden")).toBe(true);
    expect(alerts.isHidden("machine:laptop:snoozed")).toBe(true);
    expect(alerts.isHidden("machine:laptop:shown")).toBe(false);
  });

  test("a satellite dismisses what it relayed, and the problems of a thing that only the hub runs", () => {
    writeMachineReport(vault, { machine: "laptop", version: "1", problems: [{ key: "telegram", ...problem }] }, now);
    const { alerts, relay } = make();
    relay.exchange();
    alerts.report("eva_work:mail", problem);
    alerts.report("things_calendar", problem);
    hub = false;
    relay.exchange();
    expect(alerts.openAlerts()).toEqual([]);
  });

  test("a relayed windows shell gap and a plain history notice are dismissed, not resolved", () => {
    const keys = ["shell_wall", "vault_plain_history:a.md"];
    writeMachineReport(
      vault,
      { machine: "laptop", version: "1", problems: keys.map((key) => ({ key, ...problem })) },
      now,
    );
    const { alerts, relay } = make();
    relay.exchange();
    expect(alerts.openAlerts()).toHaveLength(2);
    writeMachineReport(vault, { machine: "laptop", version: "1", problems: [] }, now);
    relay.exchange();
    expect(alerts.openAlerts()).toEqual([]);
  });

  test("logs once when another machine holds the report file of this machine's name", () => {
    writeMachineReport(vault, { machine: "Hub PC", version: "1", problems: [] }, now);
    const { relay } = make("hub pc");
    relay.exchange();
    relay.exchange();
    expect(logs.filter((line) => line.includes("Another machine's report"))).toHaveLength(1);
  });
});
