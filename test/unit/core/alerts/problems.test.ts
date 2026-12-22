import { describe, expect, test } from "bun:test";
import { AlertCenter, type Alert, type AlertProblem } from "../../../../src/core/alerts/alert-center.ts";
import { Problems } from "../../../../src/core/alerts/problems.ts";

const problem: AlertProblem = { level: "warn", message: "Broke.", resolvedMessage: "Fixed." };

function make(
  readStructureWarning = (): boolean => false,
  readPlainHistory = (_key: string): boolean => false,
): { alerts: AlertCenter; problems: Problems } {
  const alerts = new AlertCenter({ now: () => new Date("2026-10-17T10:00:00Z") });
  const problems = new Problems({ alerts, readStructureWarning, readPlainHistory });
  return { alerts, problems };
}

describe("Problems", () => {
  test("reports, hides, snoozes and shows a problem, and lists the history", () => {
    const { problems } = make();
    const heard: Alert[] = [];
    const stop = problems.onAlert((alert) => {
      heard.push(alert);
    });
    problems.report("telegram_poll", problem);
    expect(heard.map((alert) => alert.key)).toEqual(["telegram_poll"]);
    expect(problems.hide("telegram_poll")).toBe(true);
    expect(problems.hide("vault_sync")).toBe(false);
    expect(problems.show("telegram_poll")).toBe(true);
    expect(problems.snooze("telegram_poll", "2026-10-17T09:00:00Z")).toBe("past_time");
    expect(problems.snooze("telegram_poll", "2026-10-18T09:00:00Z")).toBe("snoozed");
    const entries = problems.history().entries;
    expect(entries.length).toBeGreaterThan(0);
    stop();
    problems.report("other", problem);
    expect(heard).toHaveLength(1);
  });

  test("a read of the vault structure warning answers for the key of that warning, and nothing else", () => {
    const reads: string[] = [];
    const { alerts, problems } = make(() => {
      reads.push("structure");
      return true;
    });
    alerts.report("vault_structure", problem);
    expect(problems.hide("vault_structure")).toBe(true);
    expect(reads).toEqual(["structure"]);
    // The read of the warning decides: this class does not hide the entry itself.
    expect(alerts.isHidden("vault_structure")).toBe(false);
  });

  test("a read notice about plain history closes, and does not stay as a hidden problem", () => {
    const { alerts, problems } = make(
      () => false,
      (key) => key === "vault_plain_history:a.md",
    );
    alerts.report("vault_plain_history:a.md", problem);
    expect(problems.hide("vault_plain_history:a.md")).toBe(true);
    expect(alerts.openAlerts()).toEqual([]);
  });

  test("marks the history read, one entry or all", () => {
    const { problems } = make();
    problems.report("a", problem);
    problems.report("b", problem);
    const seqs = problems.history().entries.map((entry) => entry.seq);
    expect(problems.markRead({ seqs: [seqs[0] ?? 0] }).entries.map((entry) => entry.read)).toEqual([true, false]);
    expect(problems.markRead({ all: true }).entries.every((entry) => entry.read)).toBe(true);
  });

  test("an unclean exit becomes a warning notice", () => {
    const { alerts, problems } = make();
    const heard: Alert[] = [];
    alerts.onAlert((alert) => {
      heard.push(alert);
    });
    problems.reportUncleanExit();
    expect(heard.map((alert) => [alert.key, alert.level])).toEqual([["unclean_exit", "warn"]]);
  });
});
