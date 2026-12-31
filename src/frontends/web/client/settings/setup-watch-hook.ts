import { useEffect, useRef } from "react";
import { api } from "../api/api.ts";

type SetupState = Awaited<ReturnType<typeof api.setupState>>;

const setupPollMs = 5_000;

/**
 * Keeps the setup of Settings fresh. The person does a part of it elsewhere, such as in Telegram or on another device.
 * A return to the page reads the state again. While `stepWaits` is true, the page of an open setup step also reads it
 * again and again, because that page says that Eva sees each change by herself.
 */
export function useSetupWatch({
  stepWaits,
  reload,
  onRead,
}: {
  readonly stepWaits: boolean;
  readonly reload: () => void;
  readonly onRead: (fresh: SetupState) => void;
}): void {
  // A new function at each render of the parent must not start the watch again.
  const latest = useRef({ reload, onRead });
  latest.current = { reload, onRead };
  useEffect(() => {
    const onVisible = (): void => {
      if (document.visibilityState === "visible") latest.current.reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  useEffect(() => {
    if (!stepWaits) return undefined;
    let isCurrent = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // One read at a time: Eva asks other programs for the state, which can take a while.
    const readLater = (): void => {
      timer = setTimeout(() => {
        if (document.visibilityState !== "visible") {
          readLater();
          return;
        }
        api
          .setupState()
          .then(
            (fresh) => {
              if (isCurrent) latest.current.onRead(fresh);
            },
            // The next read tries again.
            () => undefined,
          )
          .finally(() => {
            if (isCurrent) readLater();
          });
      }, setupPollMs);
    };
    readLater();
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [stepWaits]);
}
