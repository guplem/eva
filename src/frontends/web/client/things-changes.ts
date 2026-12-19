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
