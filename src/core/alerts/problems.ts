import type { Alert, AlertCenter, AlertProblem } from "./alert-center.ts";
import type { HistoryEntry } from "./notification-history.ts";
import { uncleanExitMessage } from "./problem-rules.ts";
import { vaultStructureKey } from "./problem-keys.ts";

/** The notification center reads the history through this. */
export interface NotificationsView {
  readonly entries: readonly HistoryEntry[];
}

export interface ProblemsOptions {
  readonly alerts: AlertCenter;
  /** The person read the vault structure warning. False when no such warning is open. */
  readonly readStructureWarning: () => boolean;
  /** The person read the notice about plain versions in the vault history, if the key names one. */
  readonly readPlainHistory: (key: string) => boolean;
}

/** The open problems and the notification history, as the front ends report, hide and read them. */
export class Problems {
  private readonly options: ProblemsOptions;

  constructor(options: ProblemsOptions) {
    this.options = options;
  }

  /** Calls the listener with each alert. Returns an unsubscribe. */
  onAlert(listener: (alert: Alert) => Promise<void> | void): () => void {
    return this.options.alerts.onAlert(listener);
  }

  /** A front end reports a problem that only it can see, such as a Telegram poll that fails. */
  report(key: string, problem: AlertProblem | null): void {
    this.options.alerts.report(key, problem);
  }

  /**
   * The person dismissed an open problem. It stays listed, but the visor stops counting it,
   * until it rises to an error or clears. False when no such problem is open.
   */
  hide(key: string): boolean {
    if (key === vaultStructureKey) return this.options.readStructureWarning();
    if (this.options.readPlainHistory(key)) {
      // Read means closed: a restart opens only an unread notice again.
      this.options.alerts.hide(key);
      this.options.alerts.dismiss(key);
      return true;
    }
    return this.options.alerts.hide(key);
  }

  /**
   * The person snoozed an open problem until a time, such as tomorrow morning (#1315). Unlike a
   * dismiss, a snooze closes no notice: the notice comes back at that time.
   */
  snooze(key: string, until: string): "snoozed" | "not_open" | "past_time" {
    return this.options.alerts.snooze(key, until);
  }

  /** The person brought back a snoozed or dismissed problem (#1315). */
  show(key: string): boolean {
    return this.options.alerts.show(key);
  }

  /** The notification history, oldest first. */
  history(): NotificationsView {
    return { entries: this.options.alerts.historyEntries() };
  }

  /** A read is no fix, so "all" leaves the open problems as they are (#1315). */
  markRead(choice: { readonly seqs: readonly number[] } | { readonly all: true }): NotificationsView {
    if ("all" in choice) this.options.alerts.markAllRead();
    else this.options.alerts.markRead(choice.seqs);
    return this.history();
  }

  /** The start found the marker of a run that never stopped cleanly. */
  reportUncleanExit(): void {
    this.options.alerts.notify("unclean_exit", "warn", uncleanExitMessage);
  }
}
