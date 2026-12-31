import { useEffect } from "react";

const retryMs = 2_000;

/**
 * Reads the chat list until the page knows whether to show the login or the app. The live events and the return to the
 * page start only after that. So a first read that fails, such as on a weak network, must try again here, or the page
 * loads for ever.
 */
export function useFirstRead(waits: boolean, read: () => Promise<void>): void {
  useEffect(() => {
    if (!waits) return undefined;
    let isCurrent = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Each try waits for the one before: a newer read replaces an older one, so a slow network would never finish one.
    const tryRead = async (): Promise<void> => {
      await read();
      if (isCurrent) timer = setTimeout(() => void tryRead(), retryMs);
    };
    void tryRead();
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [waits, read]);
}
