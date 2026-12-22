import { useEffect } from "react";
import type { VaultSyncState } from "../api/api.ts";
import type { Destination } from "./navigation.ts";

/** Closes the dialog of the note conflicts: at the end of the conflict, on Escape and on another page. */
export function useConflictsEnd({
  syncStatus,
  hasDialogOnTop,
  screen,
  conflictsOpen,
  setConflictsOpen,
}: {
  readonly syncStatus: VaultSyncState["status"] | undefined;
  readonly hasDialogOnTop: boolean;
  readonly screen: Destination;
  readonly conflictsOpen: boolean;
  readonly setConflictsOpen: (open: boolean) => void;
}): void {
  // The conflict can end elsewhere, such as with a pick from Telegram: the dialog then has nothing to show.
  useEffect(() => {
    // Not on "offline": a failed pull leaves the conflict open, and the picks still work.
    if (syncStatus === "ok") setConflictsOpen(false);
  }, [syncStatus]);

  useEffect(() => {
    if (!conflictsOpen) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      // A device request shows on top, and Escape must not close the dialog under it.
      if (event.key === "Escape" && !hasDialogOnTop) setConflictsOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [conflictsOpen, hasDialogOnTop]);

  // Another page has its own content: the dialog must not stay over it.
  useEffect(() => {
    setConflictsOpen(false);
  }, [screen]);
}
