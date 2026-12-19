/**
 * The notice that the person's Things changed (#1426). `eva things` runs in its own process and tells the running Eva
 * what it changed. Eva then syncs the calendar events and tells each open page.
 */

/** What `eva things` changed: the vault paths of the Thing files that it wrote. A change of the session has none. */
export interface ThingsReport {
  readonly paths: readonly string[];
}

/**
 * The most paths in one report. A larger import sends the first ones: the pages read every Thing again anyway, and
 * the periodic pass syncs the other events.
 */
export const thingsReportLimit = 1_000;

/** The page event: the Things changed, so each view of them reads again. */
export interface ThingsChangedEvent {
  readonly kind: "things_changed";
}

export const thingsChangedEvent: ThingsChangedEvent = { kind: "things_changed" };
