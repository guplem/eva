/** Marks the open chat as seen, so the chat list of every device stops showing it as unread (issue 381). */
import { useEffect } from "react";
import { api, type SessionRecord } from "../api/api.ts";
import { hasUnseenTurns } from "./branch-path.ts";
import { pageActivity } from "../alerts/person-activity.ts";

/**
 * Marks each unseen turn of the open chat and its forks as seen while the page is in view. A page
 * in the background, or a list that covers the chat on a phone, shows no answer, so it marks nothing.
 * A page whose person is away marks nothing either (#1136): the mark would close the notification
 * that the phone just showed. The mark goes out when the person comes back.
 * The core then tells every device, which fetches the list again.
 */
export function useMarkSeen(tree: readonly SessionRecord[], shown: boolean): void {
  // A string, so the effect runs again only when a new turn ends, not at each render. Only the turns
  // that the page shows count: the list can know a turn whose text did not arrive yet.
  const shownCounts = tree.map((session) => ({ ...session, turnCount: session.turns.length }));
  const unseen = JSON.stringify(shownCounts.filter(hasUnseenTurns).map((session) => [session.id, session.turnCount]));
  useEffect(() => {
    const marks = JSON.parse(unseen) as [string, number][];
    if (!shown || marks.length === 0) return undefined;
    const mark = (): void => {
      if (document.visibilityState !== "visible" || !pageActivity.isActive()) return;
      for (const [sessionId, turnCount] of marks) {
        // A failed mark keeps the chat unread, and the next visit tries again: no error is worth a toast.
        api.markSeen(sessionId, turnCount).catch(() => undefined);
      }
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    const stopBack = pageActivity.onBack(mark);
    return () => {
      document.removeEventListener("visibilitychange", mark);
      stopBack();
    };
  }, [unseen, shown]);
}
