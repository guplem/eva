import { isEvaError } from "../../shared/errors.ts";
import type { InBackground } from "../../shared/background.ts";
import type { Logger } from "../../shared/logger.ts";
import type { AlertCenter } from "../alerts/alert-center.ts";
import { thingCalendarProblemKey } from "../alerts/problem-keys.ts";
import { upgradeIsOpen } from "../vault/vault-structure.ts";
import { ThingCalendar, type CalendarAnswer, type ThingCalendarPort } from "./thing-calendar.ts";
import { ownerFolders, type ThingEntry } from "./thing-scan.ts";
import type { ThingsReport } from "./things-changed.ts";
import type { ThingsService } from "./things-service.ts";

/** The one notice that Eva cannot write the events of the Things. */
const thingCalendarOffKey = "things_calendar_off";
/** The news that Eva changed a Thing to match its edited event (#1438). The Thing's id follows, so each news stays. */
const thingCalendarChangePrefix = "thing_calendar_change:";
const thingCalendarOffMessage =
  'A Thing with less than a day between its start and its finish gets a Google Calendar event with an alert, but Eva cannot write to your calendar. Turn on Calendar with "Read and change" in Settings > Connections > Google. Until then, Eva sends her own alert at the start of each such Thing.';

/** True for a vault path in the folder of Eva's own work (#1417). */
function isEvaWorkPath(path: string): boolean {
  return path.replaceAll("\\", "/").toLowerCase().startsWith(`${ownerFolders.eva.toLowerCase()}/`);
}

export interface ThingCalendarKeeperOptions {
  readonly vaultPath: string | null;
  /** The person's Things. Null with no vault. */
  readonly things: ThingsService | null;
  readonly port: ThingCalendarPort;
  /** Read at each call: a change of the setting applies at once. */
  readonly timeZone: () => string;
  readonly now: () => Date;
  /** Read at each call: only the hub writes the events, so one machine writes the `calendar` key (#1414). */
  readonly isHub: () => boolean;
  /** Runs the work in the sync queue of the vault. */
  readonly exclusive: <Result>(work: () => Result) => Promise<Result>;
  /** True while an Assistant or specialist chat runs a turn. */
  readonly vaultTurnRunning: () => boolean;
  readonly alerts: AlertCenter;
  readonly logger?: Logger;
  readonly inBackground: InBackground;
}

/** The Google Calendar events of the narrow Things: when Eva syncs them, and what she tells the person about them. */
export class ThingCalendarKeeper {
  private readonly options: ThingCalendarKeeperOptions;
  /** Null with no vault. */
  private readonly thingCalendar: ThingCalendar | null;
  /** The end of the last check for the start of a narrow Thing: a start before Eva started sends no alert. */
  private lastThingStartCheck: Date;

  constructor(options: ThingCalendarKeeperOptions) {
    this.options = options;
    this.lastThingStartCheck = options.now();
    const { vaultPath, things, alerts } = options;
    this.thingCalendar =
      vaultPath === null || things === null
        ? null
        : new ThingCalendar({
            vaultPath,
            things,
            port: options.port,
            timeZone: options.timeZone,
            now: options.now,
            write: (work) => this.write(vaultPath, work),
            alerts: {
              ask: (key, message) => {
                alerts.report(key, {
                  level: "warn",
                  message,
                  resolvedMessage: "The Thing and its calendar event agree again.",
                });
              },
              // An answer is no "resolved" problem: the person knows it already.
              close: (key) => {
                alerts.dismiss(key);
              },
              failure: (message) => {
                alerts.report(
                  thingCalendarProblemKey,
                  message === null
                    ? null
                    : {
                        level: "warn",
                        message,
                        resolvedMessage: "Eva updates the calendar events of the Things again.",
                      },
                );
              },
              calendarOff: () => {
                alerts.notifyOnce(thingCalendarOffKey, "news", thingCalendarOffMessage);
              },
              // A change that Eva made from an edited event: news, not a problem to fix (#1438).
              notice: (thingId, message) => {
                alerts.notify(thingCalendarChangePrefix + thingId, "news", message);
              },
            },
          });
  }

  /**
   * The calendar pass of the Things, on the hub (#1414). Each round of Eva's work runs it (#1415), never inside
   * `vault.exclusive`: each write of the pass waits for it.
   */
  async pass(): Promise<void> {
    if (this.options.isHub()) await this.thingCalendar?.pass();
  }

  /** Syncs the event of a Thing that an operation of Eva wrote. The write does not wait for Google. */
  changed(entry: ThingEntry): void {
    const calendar = this.thingCalendar;
    if (calendar !== null && this.options.isHub())
      this.options.inBackground("The calendar event of a Thing", () => calendar.changed(entry));
  }

  /** Syncs the events of the Things that `eva things` changed in its own process (#1426). */
  reported(report: ThingsReport): void {
    const calendar = this.thingCalendar;
    const things = this.options.things;
    if (calendar === null || things === null || !this.options.isHub()) return;
    // The command must not wait for Google, so the sync goes on after the answer.
    this.options.inBackground("The calendar events of the Things that eva things changed", () =>
      this.syncReported(calendar, things, report),
    );
  }

  /** The person's answer to the question about a calendar event that someone edited (#1414). Only the hub asks. */
  async answer(thingId: string, answer: CalendarAnswer): Promise<void> {
    if (this.options.isHub()) await this.thingCalendar?.answer(thingId, answer);
  }

  /**
   * Eva's own alert at the start of each narrow Thing, when she cannot write calendar events (#1414). It runs each
   * minute on the hub.
   */
  alertStarts(): void {
    const calendar = this.thingCalendar;
    // Before the first pass, Eva does not know yet whether the calendar alerts: the window waits for it.
    if (calendar?.canWrite === null) return;
    const from = this.lastThingStartCheck;
    const to = this.options.now();
    this.lastThingStartCheck = to;
    if (calendar?.canWrite !== false || !this.options.isHub()) return;
    try {
      for (const { thing } of calendar.startsBetween(from, to))
        this.options.alerts.notify(`thing_start:${thing.id ?? ""}`, "news", `"${thing.name ?? ""}" starts now.`);
    } catch (error) {
      // A Thing that Eva cannot read must not stop the rest of the tick.
      this.options.logger?.log("warn", "Eva could not check the starts of the Things.", {
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** One file that Eva cannot read or sync must not stop the others. */
  private async syncReported(calendar: ThingCalendar, things: ThingsService, report: ThingsReport): Promise<void> {
    for (const path of report.paths) {
      // A Thing of Eva has no calendar event: the pages already heard of it.
      if (isEvaWorkPath(path)) continue;
      try {
        await calendar.changed(things.get(path));
      } catch (error) {
        if (isEvaError(error) && error.code === "thing_not_found") continue;
        this.options.logger?.log("error", "The calendar event of a Thing failed.", {
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  /**
   * Runs a write of the calendar sync between two sync steps. It waits, with null, during a turn or a vault upgrade:
   * the next pass writes it. Only the hub writes.
   */
  private async write<Result>(vaultPath: string, work: () => Result): Promise<{ readonly done: Result } | null> {
    if (!this.options.isHub() || upgradeIsOpen(vaultPath)) return null;
    return this.options.exclusive(() =>
      this.options.vaultTurnRunning() || upgradeIsOpen(vaultPath) ? null : { done: work() },
    );
  }
}
