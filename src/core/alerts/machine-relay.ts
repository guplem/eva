import type { Logger } from "../../shared/logger.ts";
import { evaVersion } from "../../shared/version.ts";
import { calendarQuestionPrefix } from "../things/thing-calendar.ts";
import type { AlertCenter } from "./alert-center.ts";
import { machineReportFile, readMachineReports, writeMachineReport } from "./machine-reports.ts";
import { thingCalendarProblemKey, vaultPlacesKey, vaultStructureKey } from "./problem-keys.ts";
import { relayedProblem } from "./problem-rules.ts";

export interface MachineRelayOptions {
  readonly alerts: AlertCenter;
  readonly vaultPath: string | null;
  /** The name of this machine, which names its report file. */
  readonly machine: string;
  /** Read at each call: a hook of the sync runs before the tick notices a role change. */
  readonly isHub: () => boolean;
  readonly now: () => Date;
  readonly logger?: Logger;
}

/** The problems of each machine as they travel through the vault: this machine writes its report, and the hub reads the others. */
export class MachineRelay {
  private readonly options: MachineRelayOptions;
  /** The keys of the problems that this hub relays now, by report file. */
  private relayed: Map<string, ReadonlySet<string>>;
  /** True after the first read of the machine reports has dropped the stale relayed hidden marks. */
  private hiddenMarksChecked: boolean;
  private reportNameTaken: boolean;

  constructor(options: MachineRelayOptions) {
    this.options = options;
    this.relayed = new Map();
    this.hiddenMarksChecked = false;
    this.reportNameTaken = false;
  }

  /**
   * Writes this machine's open problems to the vault, and the next save pushes them. Only the hub
   * runs Telegram, so the hub raises the problems of the other machines (#126).
   */
  exchange(): void {
    const { alerts, vaultPath, machine } = this.options;
    if (vaultPath === null) return;
    // The role reads hub.json now, because this hook runs before the tick notices a role change.
    const isHub = this.options.isHub();
    if (!isHub) {
      // The new hub sends these problems, so a "resolved" line from here would be false.
      for (const keys of this.relayed.values()) for (const key of keys) alerts.dismiss(key);
      this.relayed = new Map();
      // A satellite runs no Thing of Eva, so nothing would clear their problems of its time as hub.
      for (const alert of alerts.openAlerts()) if (alert.key.startsWith("eva_work:")) alerts.dismiss(alert.key);
      // A satellite runs no calendar pass, so nothing would close its questions and its problem.
      for (const alert of alerts.openAlerts())
        if (alert.key.startsWith(calendarQuestionPrefix) || alert.key === thingCalendarProblemKey)
          alerts.dismiss(alert.key);
    }
    const problems = alerts
      .openAlerts()
      // A sync problem would travel through the sync that it breaks, so it arrives only after it clears.
      .filter((alert) => alert.key !== "vault_sync" && !alert.key.startsWith("machine:"))
      // The hub warns about the vault structure itself, so a relay of it would come twice (#801).
      .filter((alert) => alert.key !== vaultStructureKey)
      // Every machine sees the same vault and warns about its places itself (#1183).
      .filter((alert) => alert.key !== vaultPlacesKey)
      // The hub sends the reminders, so it must know which notice the person hid here.
      .map((alert) => {
        if (!alerts.isHidden(alert.key)) return alert;
        const hiddenUntil = alerts.snoozedUntil(alert.key);
        return { ...alert, hidden: true as const, ...(hiddenUntil === undefined ? {} : { hiddenUntil }) };
      });
    const now = this.options.now();
    const written = writeMachineReport(vaultPath, { machine, version: evaVersion, problems }, now);
    if (written === "no_vault") return;
    this.noticeReportName(written === "name_taken");

    if (!isHub) {
      this.forgetStaleRelayedMarks();
      return;
    }
    const relayed = new Map<string, ReadonlySet<string>>();
    for (const { file, report } of readMachineReports(vaultPath)) {
      if (report === null) {
        // A broken file, such as one in a sync conflict, keeps its problems until it reads again.
        const kept = this.relayed.get(file);
        if (kept !== undefined) relayed.set(file, kept);
        continue;
      }
      if (report.machine === machine) continue;
      const ageMs = report.reportedAt === undefined ? null : now.getTime() - Date.parse(report.reportedAt);
      const keys = new Set<string>();
      for (const problem of report.problems) {
        const key = `machine:${report.machine}:${problem.key}`;
        keys.add(key);
        // The person hid it on that machine, so the hub sends no alert for it either.
        alerts.relayMark(
          key,
          problem.hidden === true
            ? { level: problem.level, ...(problem.hiddenUntil === undefined ? {} : { until: problem.hiddenUntil }) }
            : null,
        );
        alerts.report(key, relayedProblem(report.machine, machine, machineReportFile(report.machine), problem, ageMs));
      }
      relayed.set(file, keys);
    }
    for (const [file, keys] of this.relayed)
      for (const key of keys) {
        if (relayed.get(file)?.has(key) === true) continue;
        // Windows sends its gap as news now, so "The shell stays out of the vault" would be false (#825).
        if (key.endsWith(":shell_wall")) alerts.dismiss(key);
        // A read notice about plain versions is no fix: the remote still holds them, so "resolved" would be false (#1110).
        else if (key.includes(":vault_plain_history:")) alerts.dismiss(key);
        else alerts.report(key, null);
      }
    this.relayed = relayed;
    this.forgetStaleRelayedMarks();
  }

  /**
   * Once, after the first read of the machine reports. A relayed problem that cleared while Eva
   * was off never reports "resolved" here, so its saved mark would silence its next failure.
   */
  private forgetStaleRelayedMarks(): void {
    if (this.hiddenMarksChecked) return;
    this.hiddenMarksChecked = true;
    this.options.alerts.forgetHiddenUnlessOpen((key) => key.startsWith("machine:"));
  }

  /** Logs once when another machine's report holds the file of this machine's name. */
  private noticeReportName(taken: boolean): void {
    if (taken && !this.reportNameTaken)
      this.options.logger?.log("warn", "Another machine's report uses the file of this machine's name.", {
        file: machineReportFile(this.options.machine),
      });
    this.reportNameTaken = taken;
  }
}
