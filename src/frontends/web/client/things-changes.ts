/**
 * The page's own notice that the Things changed (#1426). Eva sends `things_changed` after each change: from
 * `eva things`, from a chat or from another page. A socket that opens again also sends it here, because the page
 * missed the events while it was down. Each view of the Things reads again.
 */
const listeners = new Set<() => void>();

export function noticeThingsChanged(): void {
  for (const listener of listeners) listener();
}

export function onThingsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The timer of `followSession`, a seam that a test replaces. */
export interface SessionTimers {
  readonly set: (run: () => void, ms: number) => unknown;
  readonly clear: (id: unknown) => void;
}

const realTimers: SessionTimers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (id) => {
    clearTimeout(id as ReturnType<typeof setTimeout>);
  },
};

const sessionTickMs = 60_000;
let sessionTimer: { readonly id: unknown; readonly timers: SessionTimers } | null = null;

/**
 * While a session runs, a Thing can stop fitting in the time left, and no event says so (#1452). Each view gives the
 * minutes left that it read, or null with no session. While a session runs, each view reads the Things again after a
 * minute. One timer serves every view, and the newest read replaces it.
 */
export function followSession(minutesLeft: number | null, timers: SessionTimers = realTimers): void {
  if (sessionTimer !== null) sessionTimer.timers.clear(sessionTimer.id);
  sessionTimer = null;
  if (minutesLeft === null) return;
  const id = timers.set(() => {
    sessionTimer = null;
    noticeThingsChanged();
  }, sessionTickMs);
  sessionTimer = { id, timers };
}

/** `followSession` for the cards that a view read. A view with no card knows nothing of the session. */
export function followSessionOf(cards: readonly { readonly sessionMinutesLeft: number | null }[]): void {
  const [first] = cards;
  if (first !== undefined) followSession(first.sessionMinutesLeft);
}
