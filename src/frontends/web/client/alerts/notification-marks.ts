import type { Dispatch, RefObject, SetStateAction } from "react";
import type { HistoryEntry } from "../../../../core/alerts/notification-history.ts";
import { api, ApiError, type EvaStatus } from "../api/api.ts";
import { snoozeEnd } from "./notification-center.ts";
import { withPendingMarks, type PendingMark } from "./problem-actions.ts";

type Problems = EvaStatus["problemDetails"];

/** What the person does in the notification center: dismiss, snooze and bring back a problem, and read an entry. */
interface NotificationMarks {
  readonly dismissProblem: (key: string) => void;
  readonly snoozeProblem: (key: string) => void;
  readonly bringBackProblem: (key: string) => void;
  readonly readEntries: (seqs: readonly number[]) => void;
  readonly readAll: () => void;
}

/** Each action shows at once and goes to Eva. The refs hold what she has not answered yet. */
export function notificationMarks({
  pendingMarks,
  hideAnswers,
  pendingReads,
  pendingAll,
  setProblems,
  showProblems,
  showEntries,
  showPendingReads,
  showError,
  refreshProblems,
}: {
  readonly pendingMarks: RefObject<ReadonlyMap<string, PendingMark>>;
  readonly hideAnswers: RefObject<number>;
  readonly pendingReads: RefObject<ReadonlySet<number>>;
  readonly pendingAll: RefObject<boolean>;
  readonly setProblems: Dispatch<SetStateAction<Problems>>;
  readonly showProblems: (list: Problems) => void;
  readonly showEntries: (entries: readonly HistoryEntry[]) => void;
  readonly showPendingReads: () => void;
  readonly showError: (caught: unknown) => void;
  readonly refreshProblems: () => Promise<void>;
}): NotificationMarks {
  /**
   * Sends a dismiss, a snooze or a bring back (#1315). The problem moves at once; the answer brings
   * the true list.
   */
  const markProblem = (key: string, mark: PendingMark, send: () => Promise<EvaStatus>): void => {
    pendingMarks.current = new Map([...pendingMarks.current, [key, mark]]);
    setProblems((current) => withPendingMarks(current, pendingMarks.current));
    const settle = (): void => {
      const left = new Map(pendingMarks.current);
      // A later tap on the same problem, such as Bring back right after a snooze, keeps its own mark.
      if (left.get(key) === mark) left.delete(key);
      pendingMarks.current = left;
      hideAnswers.current += 1;
    };
    // Eva marks the problem's history entries as read too.
    showPendingReads();
    send().then(
      (status) => {
        settle();
        showProblems(status.problemDetails);
      },
      (caught: unknown) => {
        settle();
        // A 404 means that the problem cleared meanwhile: the fresh list says so.
        if (!(caught instanceof ApiError && caught.status === 404)) showError(caught);
        void refreshProblems();
      },
    );
  };
  const dismissProblem = (key: string): void => {
    markProblem(key, { hidden: true }, () => api.hideProblem(key));
  };
  const snoozeProblem = (key: string): void => {
    const until = snoozeEnd(new Date());
    markProblem(key, { hidden: true, snoozedUntil: until }, () => api.snoozeProblem(key, until));
  };
  const bringBackProblem = (key: string): void => {
    markProblem(key, { hidden: false }, () => api.showProblem(key));
  };
  const readEntries = (seqs: readonly number[]): void => {
    pendingReads.current = new Set([...pendingReads.current, ...seqs]);
    showPendingReads();
    const settle = (): void => {
      pendingReads.current = new Set([...pendingReads.current].filter((seq) => !seqs.includes(seq)));
      hideAnswers.current += 1;
    };
    api.markNotificationsRead({ seqs }).then(
      (view) => {
        settle();
        showEntries(view.entries);
      },
      (caught: unknown) => {
        settle();
        showError(caught);
        void refreshProblems();
      },
    );
  };
  const readAll = (): void => {
    // A read is no fix, so the open problems stay as they are (#1315).
    pendingAll.current = true;
    showPendingReads();
    const settle = (): void => {
      pendingAll.current = false;
      hideAnswers.current += 1;
    };
    api.markNotificationsRead({ all: true }).then(
      (view) => {
        settle();
        showEntries(view.entries);
      },
      (caught: unknown) => {
        settle();
        showError(caught);
        void refreshProblems();
      },
    );
  };
  return { dismissProblem, snoozeProblem, bringBackProblem, readEntries, readAll };
}
