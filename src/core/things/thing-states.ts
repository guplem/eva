/**
 * The state of each Thing file, for the mark that the file lists show in place of a type badge (#1590). A list of files
 * needs no more, so the answer leaves out the names, the descriptions and the dates.
 */
import { evaWorkFields } from "./eva-work-runner.ts";
import { sessionMinutesLeft } from "./thing-requests.ts";
import { viewThing, type ThingView } from "./thing-view.ts";
import type { ThingEntry } from "./thing-scan.ts";
import type { ThingsOverview, ThingsService } from "./things-service.ts";

/** The part of a Thing that decides the word of its state. */
export type ThingStateFacts = Pick<ThingView, "state" | "blockReason" | "completion" | "deleted" | "unmetNeeds">;

export interface ThingFileState extends ThingStateFacts {
  readonly path: string;
  /** True for a Thing of Eva that the person turned off. */
  readonly off: boolean;
}

export interface ThingFileStates {
  readonly things: readonly ThingFileState[];
  /** The Thing files that Eva cannot read. */
  readonly broken: readonly string[];
  /** The whole minutes left in the person's session, or null when none runs. */
  readonly sessionMinutesLeft: number | null;
}

export function thingFileStates(person: ThingsService, ofEva: ThingsService): ThingFileStates {
  // Each overview scans a vault folder, and the file lists ask often, so each owner has one.
  const personOverview = person.overview();
  const evaOverview = ofEva.overview();
  const stateIn = (overview: ThingsOverview, entry: ThingEntry, off: boolean): ThingFileState => {
    const { path, state, blockReason, completion, deleted, unmetNeeds } = viewThing(overview, entry);
    return { path, state, blockReason, completion, deleted, unmetNeeds, off };
  };
  return {
    things: [
      ...personOverview.entries.map((entry) => stateIn(personOverview, entry, false)),
      ...evaOverview.entries.map((entry) => stateIn(evaOverview, entry, !evaWorkFields(ofEva.headerOf(entry)).enabled)),
    ],
    broken: [...personOverview.broken, ...evaOverview.broken].map(({ path }) => path),
    sessionMinutesLeft: sessionMinutesLeft(personOverview),
  };
}

export function redactThingFileStates(states: ThingFileStates, redact: (text: string) => string): ThingFileStates {
  return { ...states, things: states.things.map((thing) => ({ ...thing, unmetNeeds: thing.unmetNeeds.map(redact) })) };
}
