import { useEffect, type RefObject } from "react";
import type { EventSubscription } from "../api/api.ts";
import { isLongHide } from "../api/event-stream.ts";
import { outbox } from "../composer/page-outbox.ts";
import { unsentTexts } from "../composer/page-unsent-texts.ts";

/** Brings the page up to date when the person comes back to it, or when the network comes back. */
export function usePageReturn({
  authenticated,
  recover,
  events,
}: {
  readonly authenticated: boolean | null;
  readonly recover: () => Promise<void>;
  readonly events: RefObject<EventSubscription | null>;
}): void {
  useEffect(() => {
    if (authenticated !== true) return undefined;
    let hiddenAt: number | null = document.visibilityState === "visible" ? null : Date.now();
    const onVisible = (): void => {
      if (document.visibilityState !== "visible") {
        hiddenAt = Date.now();
        // A hidden page can stop before the pause ends, and the person may go on typing on the phone.
        unsentTexts.flushAll();
        return;
      }
      unsentTexts.sync().catch(() => undefined);
      void recover();
      // A phone that slept held the waits of the outbox, so a waiting message goes now (#945).
      outbox.retryNow();
      // After a long hide the socket can read open but be dead. A quick tab switch keeps a good socket.
      if (isLongHide(hiddenAt, Date.now())) events.current?.reconnect();
      else events.current?.retryNow();
      hiddenAt = null;
    };
    // The network changed, such as after flight mode or from Wi-Fi to mobile data: the old socket is dead.
    const onOnline = (): void => {
      events.current?.reconnect();
      outbox.retryNow();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [authenticated, recover]);
}
