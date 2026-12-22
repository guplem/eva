import type { Logger } from "../../shared/logger.ts";
import type { Redactor } from "../../shared/redaction.ts";
import type { HomePaths } from "../settings/home.ts";
import { AlertCenter } from "./alert-center.ts";
import { readHiddenProblems, writeHiddenProblems } from "./hidden-problems.ts";
import { readNotificationHistory, writeNotificationHistory } from "./notification-history.ts";

export interface SavedAlertsOptions {
  readonly paths: Pick<HomePaths, "hiddenProblems" | "notificationHistory">;
  readonly now: () => Date;
  /** It must know every secret already: an alert can come at any time. */
  readonly redactor: Redactor;
  readonly logger?: Logger;
}

/** Makes the alert center that keeps the hidden problems and the history in the state files of this machine. */
export function openAlertCenter(options: SavedAlertsOptions): AlertCenter {
  const { paths, now, redactor, logger } = options;
  return new AlertCenter({
    now,
    redactor,
    ...(logger === undefined ? {} : { logger }),
    hidden: readHiddenProblems(paths.hiddenProblems),
    onHiddenChange: (hidden) => {
      // A report runs in sync and runner code, so a full disk must never reach it.
      try {
        writeHiddenProblems(paths.hiddenProblems, hidden);
      } catch (error) {
        logger?.log("warn", "Eva could not save the hidden problems.", {
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    },
    history: readNotificationHistory(paths.notificationHistory),
    onHistoryChange: (history) => {
      try {
        writeNotificationHistory(paths.notificationHistory, history);
      } catch (error) {
        logger?.log("warn", "Eva could not save the notification history.", {
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    },
  });
}
