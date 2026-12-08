/**
 * Problem alerts. The owner runs Eva unattended and has only a phone, so a failure must reach
 * the owner without a /status. Each problem has a stable key: Eva sends an alert when the
 * problem starts, again at most once in 24 hours while it lasts, and one "resolved" alert when it clears.
 */
import type { Logger } from "../../shared/logger.ts";
import type { Redactor } from "../../shared/redaction.ts";
import {
  addHistoryEntry,
  emptyHistory,
  markHistoryRead,
  openSince,
  type HistoryEntry,
  type NotificationHistory,
} from "./notification-history.ts";

export type AlertLevel = "warn" | "error";

export interface Alert {
  readonly key: string;
  /** "resolved" when the problem cleared; "news" for a one-off message that is no problem. */
  readonly level: AlertLevel | "resolved" | "news";
  /** What happened and what to do, in one line. */
  readonly message: string;
  readonly at: string;
}

export interface AlertProblem {
  readonly level: AlertLevel;
  readonly message: string;
  /** The line that the resolved alert carries. */
  readonly resolvedMessage: string;
}

export interface OpenAlert extends AlertProblem {
  readonly key: string;
}

/**
 * An open problem as the status shows it: the key tells a front end which button fixes it.
 * A hidden problem is one whose notice the person hid; the web page shows no notice for it.
 */
export interface ProblemDetail extends Pick<OpenAlert, "key" | "level" | "message"> {
  readonly hidden: boolean;
  /** A snoozed problem shows again at this time (#1315). Absent when the person dismissed it, or did not hide it. */
  readonly snoozedUntil?: string;
  /** When the problem started, kept across a restart through the history. */
  readonly since: string;
}

/**
 * The mark of a problem that the person hid. A level alone is a dismiss: a higher level shows the
 * problem again. With `until`, it is a snooze, which also ends at that time (#1315). `relayed`
 * marks a copy of the mark of another machine, so the hub knows its source after a restart.
 */
export type HiddenMark = AlertLevel | { readonly level: AlertLevel; readonly until?: string; readonly relayed?: true };

/** What another machine reports about one of its problems: hidden, or null. */
export interface RelayedMark {
  readonly level: AlertLevel;
  readonly until?: string;
}

/** The mark of each problem that the person hid, by key. */
export type HiddenProblems = Readonly<Record<string, HiddenMark>>;

/** A wrong clock on the device must not hide a problem for good. */
const longestSnoozeMs = 7 * 24 * 60 * 60_000;

function markLevel(mark: HiddenMark): AlertLevel {
  return typeof mark === "string" ? mark : mark.level;
}

function markUntil(mark: HiddenMark): string | undefined {
  return typeof mark === "string" ? undefined : mark.until;
}

function markRelayed(mark: HiddenMark): boolean {
  return typeof mark !== "string" && mark.relayed === true;
}

function relayedText(mark: RelayedMark | null): string {
  return mark === null ? "" : `${mark.level} ${mark.until ?? ""}`;
}

type AlertListener = (alert: Alert) => Promise<void> | void;

export interface AlertCenterOptions {
  readonly now: () => Date;
  readonly logger?: Logger;
  readonly redactor?: Redactor;
  /** The marks saved before a restart, so a hidden problem stays hidden. */
  readonly hidden?: HiddenProblems;
  /** Saves the marks; the center does no file work. */
  readonly onHiddenChange?: (hidden: HiddenProblems) => void;
  /** The history saved before a restart. */
  readonly history?: NotificationHistory;
  /** Saves the history, as `onHiddenChange` saves the marks. */
  readonly onHistoryChange?: (history: NotificationHistory) => void;
}

interface OpenProblem {
  readonly problem: AlertProblem;
  readonly lastSentAt: number;
  readonly since: string;
}

const repeatAfterMs = 24 * 60 * 60_000;

export class AlertCenter {
  private readonly options: AlertCenterOptions;
  private readonly listeners: Set<AlertListener>;
  private readonly open: Map<string, OpenProblem>;
  private readonly hidden: Map<string, HiddenMark>;
  private history: NotificationHistory;
  /** The keys that `dismiss` closed with no resolved entry. */
  private readonly dismissed: Set<string>;
  /** What each other machine reported last about a relayed problem, as `relayedText` gives it. */
  private readonly relayedSeen: Map<string, string>;

  constructor(options: AlertCenterOptions) {
    this.options = options;
    this.listeners = new Set();
    this.open = new Map();
    this.hidden = new Map(Object.entries(options.hidden ?? {}));
    this.history = options.history ?? emptyHistory;
    this.dismissed = new Set();
    this.relayedSeen = new Map();
  }

  /** Returns an unsubscribe. */
  onAlert(listener: AlertListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** The current state of one problem: a problem, or null when it is gone. */
  report(key: string, reported: AlertProblem | null): void {
    const current = this.open.get(key);
    if (reported === null) {
      // A problem that starts again later is news, so it must show again.
      this.forgetHidden(key);
      this.relayedSeen.delete(key);
      if (current === undefined) return;
      this.open.delete(key);
      this.emit(key, "resolved", current.problem.resolvedMessage);
      this.record(key, "resolved", current.problem.resolvedMessage);
      return;
    }
    const problem = {
      ...reported,
      message: this.redact(reported.message),
      resolvedMessage: this.redact(reported.resolvedMessage),
    };
    const date = this.options.now();
    const now = date.getTime();
    // After a restart, the history still knows when the problem started. A dismissed problem starts anew.
    const fresh = this.dismissed.delete(key);
    const since = current?.since ?? (fresh ? null : openSince(this.history, key)) ?? date.toISOString();
    const mark = this.hidden.get(key);
    const hiddenLevel = mark === undefined || this.snoozeEnded(mark) ? undefined : markLevel(mark);
    // A new reason alone keeps it hidden: a relayed reason changes between failures, such as a timeout and then DNS.
    if (hiddenLevel === "error" || (hiddenLevel === "warn" && problem.level === "warn")) {
      this.open.set(key, { problem, lastSentAt: current?.lastSentAt ?? now, since });
      return;
    }
    // A problem that rose from warn to error is news, so it alerts at once. So is the end of a snooze.
    if (mark !== undefined) this.forgetHidden(key);
    else if (current !== undefined && now - current.lastSentAt < repeatAfterMs) {
      this.open.set(key, { problem, lastSentAt: current.lastSentAt, since });
      this.recordStart(key, problem, fresh);
      return;
    }
    this.open.set(key, { problem, lastSentAt: now, since });
    this.emit(key, problem.level, problem.message);
    this.recordStart(key, problem, fresh);
  }

  /**
   * A start or a rise adds an entry. A reminder, or a report after a restart, repeats the last
   * entry of its key, so it adds none.
   */
  private recordStart(key: string, problem: AlertProblem, fresh: boolean): void {
    const last = this.history.entries.findLast((entry) => entry.key === key);
    const open = last?.level === "warn" || last?.level === "error";
    const rise = last?.level === "warn" && problem.level === "error";
    // A drop from error to warn is no news: a flaky network would fill the history with flips.
    if (fresh || !open || rise) this.record(key, problem.level, problem.message);
  }

  /**
   * The person marked an open problem as read: no reminder, and no count on the visor, until the
   * problem rises to an error or clears. False when no such problem is open.
   */
  hide(key: string): boolean {
    const current = this.open.get(key);
    if (current === undefined) return false;
    this.markHidden(key, current.problem.level);
    // The person saw the problem, so its entries are read too.
    this.changeHistory(markHistoryRead(this.history, (entry) => entry.key === key));
    return true;
  }

  /**
   * Hides an open problem until a time, such as tomorrow morning (#1315). Then it shows again, and
   * Eva sends its alert again. False when no such problem is open, or the time is not later.
   */
  snooze(key: string, until: string): "snoozed" | "not_open" | "past_time" {
    const current = this.open.get(key);
    if (current === undefined) return "not_open";
    if (this.cappedTime(until) === null) return "past_time";
    this.markHidden(key, current.problem.level, until);
    this.changeHistory(markHistoryRead(this.history, (entry) => entry.key === key));
    return "snoozed";
  }

  /** Brings back a snoozed or dismissed problem, with no new alert. False when no such problem is open. */
  show(key: string): boolean {
    if (!this.open.has(key)) return false;
    this.forgetHidden(key);
    return true;
  }

  /**
   * Copies the mark of a problem that another machine reports, before the hub reports the problem.
   * Only a change on that machine counts. So a dismiss, a snooze or a bring back on the hub stays
   * until that machine changes its own mark.
   */
  relayMark(key: string, reported: RelayedMark | null): void {
    const seen = relayedText(reported);
    const before = this.relayedSeen.get(key) ?? this.seenBeforeStart(key, seen);
    this.relayedSeen.set(key, seen);
    if (seen === before) return;
    if (reported === null) this.forgetHidden(key);
    else this.markHidden(key, reported.level, reported.until, true);
  }

  /** After a start, a saved relayed mark is what the other machine reported last. A mark set here stays. */
  private seenBeforeStart(key: string, seen: string): string {
    const mark = this.hidden.get(key);
    if (mark === undefined) return "";
    return markRelayed(mark) ? `${markLevel(mark)} ${markUntil(mark) ?? ""}` : seen;
  }

  /** The time, at most 7 days ahead. Null when it is no time, or not later than now. */
  private cappedTime(until: string): string | null {
    const end = Date.parse(until);
    const now = this.options.now().getTime();
    if (Number.isNaN(end) || end <= now) return null;
    return new Date(Math.min(end, now + longestSnoozeMs)).toISOString();
  }

  /**
   * Ends each snooze whose time passed. An open problem sends its alert again, so the person hears
   * of it at the time they chose. Eva calls it once a minute.
   */
  wakeSnoozed(): void {
    const now = this.options.now().getTime();
    for (const [key, mark] of [...this.hidden]) {
      if (!this.snoozeEnded(mark)) continue;
      this.forgetHidden(key);
      const current = this.open.get(key);
      if (current === undefined) continue;
      this.open.set(key, { ...current, lastSentAt: now });
      this.emit(key, current.problem.level, current.problem.message);
    }
  }

  private snoozeEnded(mark: HiddenMark): boolean {
    const until = markUntil(mark);
    return until !== undefined && Date.parse(until) <= this.options.now().getTime();
  }

  /** The history, oldest first. */
  historyEntries(): readonly HistoryEntry[] {
    return this.history.entries;
  }

  /** Marks the entries with these numbers as read. An unknown number is skipped. */
  markRead(seqs: readonly number[]): void {
    const chosen = new Set(seqs);
    this.changeHistory(markHistoryRead(this.history, (entry) => chosen.has(entry.seq)));
  }

  /** Marks every entry as read. A read is no fix, so the open problems stay as they are (#1315). */
  markAllRead(): void {
    this.changeHistory(markHistoryRead(this.history, () => true));
  }

  /** Marks a problem at this level as hidden, open or not, until a time when one is given. */
  private markHidden(key: string, level: AlertLevel, wanted?: string, relayed = false): void {
    const until = wanted === undefined ? undefined : this.cappedTime(wanted);
    if (until === null) return;
    const current = this.hidden.get(key);
    const same =
      current !== undefined &&
      markLevel(current) === level &&
      markUntil(current) === until &&
      markRelayed(current) === relayed;
    if (same) return;
    this.hidden.set(
      key,
      until === undefined && !relayed
        ? level
        : { level, ...(until === undefined ? {} : { until }), ...(relayed ? { relayed: true as const } : {}) },
    );
    this.saveHidden();
  }

  /**
   * Forgets one problem with no resolved alert, such as a relayed problem on a hub that moved away.
   * The new hub sends it, so a "resolved" line here would be false.
   */
  dismiss(key: string): void {
    // It leaves no resolved entry, so a later report of the key is a new start.
    if (this.open.delete(key)) this.dismissed.add(key);
    this.forgetHidden(key);
    this.relayedSeen.delete(key);
  }

  /** A one-off alert, such as a start after an unclean exit, or news. It never stays open. */
  notify(key: string, level: AlertLevel | "news", message: string): void {
    this.emit(key, level, message);
    this.record(key, level, message);
  }

  /**
   * News that the person needs to hear once, such as a lasting limit of this computer (#825). The
   * history keeps it, so a restart sends no copy. After the history drops it, Eva sends it again.
   */
  notifyOnce(key: string, level: AlertLevel | "news", message: string): void {
    if (this.history.entries.some((entry) => entry.key === key && entry.level === level)) return;
    this.notify(key, level, message);
  }

  /**
   * A warning that stays open with no reminder until `dismiss`, such as a new vault structure (#801).
   * `send` sends it and adds its entry: the caller sends it once, and opens it unsent after a restart.
   */
  notice(key: string, problem: AlertProblem, send: boolean): void {
    const redacted = { ...problem, message: this.redact(problem.message) };
    const date = this.options.now();
    // An older version's warning may still be in the history, so the newest warning dates it.
    const newest = this.history.entries.findLast((entry) => entry.key === key && entry.level === problem.level);
    const since = send ? date.toISOString() : (this.open.get(key)?.since ?? newest?.at);
    this.open.set(key, { problem: redacted, lastSentAt: date.getTime(), since: since ?? date.toISOString() });
    if (send) this.notify(key, problem.level, problem.message);
  }

  /** The message of each open problem, for the status. */
  openProblems(): string[] {
    return [...this.open.values()].map((entry) => entry.problem.message);
  }

  /** Each open problem with its key, for the report that the hub reads. */
  openAlerts(): OpenAlert[] {
    return [...this.open].map(([key, entry]) => ({ key, ...entry.problem }));
  }

  /** A snooze whose time passed hides nothing, also before the next `wakeSnoozed`. */
  isHidden(key: string): boolean {
    const mark = this.hidden.get(key);
    return mark !== undefined && !this.snoozeEnded(mark);
  }

  /** The end of a running snooze, or undefined. */
  snoozedUntil(key: string): string | undefined {
    const mark = this.hidden.get(key);
    return mark === undefined || this.snoozeEnded(mark) ? undefined : markUntil(mark);
  }

  /** Each open problem for a front end, with its hidden mark. */
  problemDetails(): ProblemDetail[] {
    return [...this.open].map(([key, { problem, since }]) => {
      const snoozedUntil = this.snoozedUntil(key);
      return {
        key,
        level: problem.level,
        message: problem.message,
        hidden: this.isHidden(key),
        ...(snoozedUntil === undefined ? {} : { snoozedUntil }),
        since,
      };
    });
  }

  /**
   * Forgets each saved mark that `applies` to and whose problem is not open. Eva calls it once for
   * the relayed problems, after her first read of the machine reports: a problem that cleared
   * while she was off reports no "resolved", so its mark would stay and silence the next failure.
   */
  forgetHiddenUnlessOpen(applies: (key: string) => boolean): void {
    const stale = [...this.hidden.keys()].filter((key) => applies(key) && !this.open.has(key));
    for (const key of stale) this.hidden.delete(key);
    if (stale.length > 0) this.saveHidden();
  }

  private forgetHidden(key: string): void {
    if (this.hidden.delete(key)) this.saveHidden();
  }

  private record(key: string, level: Alert["level"], message: string): void {
    const now = this.options.now();
    this.changeHistory(
      addHistoryEntry(this.history, { key, level, message: this.redact(message), at: now.toISOString() }, now),
    );
  }

  private changeHistory(history: NotificationHistory): void {
    if (history === this.history) return;
    this.history = history;
    this.options.onHistoryChange?.(history);
  }

  private saveHidden(): void {
    this.options.onHiddenChange?.(Object.fromEntries(this.hidden));
  }

  private emit(key: string, level: Alert["level"], message: string): void {
    const alert: Alert = { key, level, message: this.redact(message), at: this.options.now().toISOString() };
    this.options.logger?.log(level === "resolved" || level === "news" ? "info" : level, alert.message, { alert: key });
    // A listener runs in sync and scheduler code, so its failure must never reach the caller.
    for (const listener of this.listeners) {
      try {
        Promise.resolve(listener(alert)).catch((error: unknown) => {
          this.logListenerFailure(error);
        });
      } catch (error) {
        this.logListenerFailure(error);
      }
    }
  }

  private logListenerFailure(error: unknown): void {
    this.options.logger?.log("warn", "An alert listener failed.", {
      reason: error instanceof Error ? error.message : String(error),
    });
  }

  private redact(text: string): string {
    return this.options.redactor?.redact(text) ?? text;
  }
}
