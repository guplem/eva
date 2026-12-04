/**
 * The location chip of the home page (#1232): where the person is, how old that point is, and a
 * link to the location card in Settings. It shows nothing when Eva knows no location.
 */
import { useEffect, useState, type ReactElement } from "react";
import { api, type CurrentPlaceView } from "./api.ts";
import { Icon } from "./icons.tsx";
import { locationSentEvent, placeChip } from "./location-words.ts";
import { settingsHash } from "./settings-routes.ts";

/** Another device, or Telegram, can send a point while the page stays open. */
const reloadEveryMs = 5 * 60_000;
/** The age in the chip counts in minutes. */
const tickEveryMs = 60_000;

export function LocationChip(): ReactElement | null {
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
        // The chip is a hint: with no answer, the page shows no chip, and the Location card says why.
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

  const chip = state === null ? null : placeChip(state.place, state.nearHome, now);
  if (chip === null) return null;
  return (
    <a
      className="mode-chip link-chip location-chip"
      href={settingsHash({ section: "personalize", item: "location" })}
    >
      <Icon name="place" />
      <span className="visually-hidden">Your location: </span>
      {chip.where}
      <span className="link-chip-site">· {chip.age}</span>
    </a>
  );
}
