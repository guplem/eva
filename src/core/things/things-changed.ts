/**
 * The notice that the person's Things changed (#1426). `eva things` runs in its own process and tells the running Eva
 * what it changed. Eva then syncs the calendar events and tells each open page.
 */

/** What `eva things` changed: the vault paths of the Thing files it wrote, and whether it wrote the session or Needs. */
export interface ThingsReport {
  readonly paths: readonly string[];
  readonly session: boolean;
}

/** The page event: the Things changed, so each view of them reads again. */
export interface ThingsChangedEvent {
  readonly kind: "things_changed";
}

export const thingsChangedEvent: ThingsChangedEvent = { kind: "things_changed" };
