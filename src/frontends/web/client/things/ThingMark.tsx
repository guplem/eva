/** The mark of a Thing file in a list of files (#1590): a checkbox with a sign for the state of the Thing. */
import { useCallback, useSyncExternalStore, type ReactElement } from "react";
import { api } from "../api/api.ts";
import { Icon } from "../ui/icons.tsx";
import { markOf, ThingMarks } from "./thing-marks.ts";
import { followSession, onThingsChanged } from "./things-changes.ts";

const marks = new ThingMarks(
  () => api.thingStates(),
  (minutesLeft) => followSession(minutesLeft),
);
onThingsChanged(() => marks.refresh());

/** Files changed a file by hand, which sends no `things_changed`. */
export const refreshThingMarks = (): void => marks.refresh();

const subscribe = (listener: () => void): (() => void) => marks.subscribe(listener);

/** [path] is the vault path, or null for a file that has none. */
export function ThingMark({ path }: { readonly path: string | null }): ReactElement {
  const state = useSyncExternalStore(
    subscribe,
    useCallback(() => (path === null ? null : marks.of(path)), [path]),
  );
  const { words, sign, tone } = markOf(state);
  return (
    <span className={`thing-mark ${tone}`} role="img" aria-label={words} data-tooltip={words}>
      {sign !== null && <Icon name={sign} />}
    </span>
  );
}
