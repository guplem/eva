/**
 * The location rows of the Status card on the Settings home page (#1251): where the person is, the
 * source, the age, the error radius and the coordinates. A button opens the location card.
 */
import { Fragment, useEffect, useState, type ReactElement } from "react";
import { api, type CurrentPlaceView } from "../api/api.ts";
import { locationFacts, locationSentEvent } from "./location-words.ts";

/** Another device, or Telegram, can send a point while the page stays open. */
const reloadEveryMs = 5 * 60_000;
/** The age counts in minutes. */
const tickEveryMs = 60_000;

export function LocationFacts({ onOpenCard }: { readonly onOpenCard: () => void }): ReactElement | null {
  const [state, setState] = useState<{ place: CurrentPlaceView | null; nearHome: boolean | null } | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let current = true;
    const load = (): void => {
      api
        .currentPlace()
        .then(({ place, nearHome }) => {
          if (!current) return;
          // A tab in the background slows its timers, so the age counts from the time of the answer.
          setNow(new Date());
          setState({ place, nearHome: nearHome ?? null });
        })
        // The rows are a hint: with no answer, the card shows none, and the Location card says why.
        .catch(() => undefined);
    };
    load();
    const reload = setInterval(load, reloadEveryMs);
    const tick = setInterval(() => setNow(new Date()), tickEveryMs);
    window.addEventListener(locationSentEvent, load);
    return () => {
      current = false;
      clearInterval(reload);
      clearInterval(tick);
      window.removeEventListener(locationSentEvent, load);
    };
  }, []);

  if (state === null) return null;
  const [where, ...rest] = locationFacts(state.place, state.nearHome, now);
  if (where === undefined) return null;
  return (
    <>
      <dt>{where.label}</dt>
      <dd className="fact-with-action">
        {where.value}
        <button className="ghost small" onClick={onOpenCard}>
          How to share
        </button>
      </dd>
      {rest.map((fact) => (
        <Fragment key={fact.label}>
          <dt>{fact.label}</dt>
          <dd>{fact.value}</dd>
        </Fragment>
      ))}
    </>
  );
}
