/**
 * The page of Eva's work (#1417): the Things that Eva runs by herself, in `.eva/Things/`. The list reuses the card of
 * the Things, and a Thing opens in the Thing view, with the fields that only a Thing of Eva has. It takes the place
 * of the Schedules page, so an old address of a schedule opens the Thing that came from it.
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import type { ThingCard } from "../../../../core/things/thing-requests.ts";
import { goUp, replaceAddress } from "../ui/back-layers.ts";
import { BackButton } from "../app/MainNav.tsx";
import {
  destinationOf,
  evaWorkAddressOf,
  evaWorkReferenceOf,
  evaWorkThingOf,
  evaWorkTitle,
} from "../app/navigation.ts";
import { ThingList } from "./ThingList.tsx";
import { ThingView } from "./ThingView.tsx";

export function EvaWorkView(): ReactElement {
  const [reference, setReference] = useState(() => evaWorkThingOf(window.location.hash));
  useEffect(() => {
    const onHashChange = (): void => {
      const hash = window.location.hash;
      // The address of another page: App shows that page, and this view goes.
      if (destinationOf(hash) !== "eva-work") return;
      const shown = evaWorkThingOf(hash);
      setReference(shown);
      newAddress(hash, shown);
    };
    newAddress(window.location.hash, evaWorkThingOf(window.location.hash));
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  return (
    <div className="main life-view">
      {reference === null ? (
        <>
          <div className="main-header">
            <div className="header-text">
              <h1>{evaWorkTitle}</h1>
              <div className="sub">The work that Eva does by herself, at the times that you set.</div>
            </div>
          </div>
          <div className="life-page life-entity">
            <ThingList place={{ owner: "eva" }} />
          </div>
        </>
      ) : (
        <EvaWorkThing key={reference} reference={reference} />
      )}
    </div>
  );
}

/** An old address of the Schedules page takes the new form in place, so Back and the menu keep the new one. */
function newAddress(hash: string, reference: string | null): void {
  const address = evaWorkAddressOf(reference);
  if (hash !== address) replaceAddress(address);
}

function EvaWorkThing({ reference: opened }: { readonly reference: string }): ReactElement {
  /** The first change of a file with no id gives it one, and a new name can move the file: the page follows the Thing. */
  const [reference, setReference] = useState(opened);
  const [version, setVersion] = useState(0);
  const [thing, setThing] = useState<ThingCard | null>(null);
  // The view runs these from effects, so each keeps one identity.
  const reload = useCallback(() => setVersion((value) => value + 1), []);
  const noGuard = useCallback(() => undefined, []);
  const latest = useRef(opened);
  const onShown = useCallback((shown: ThingCard): void => {
    setThing(shown);
    const last = latest.current;
    const next = evaWorkReferenceOf(shown);
    if (next === last) return;
    latest.current = next;
    setReference(next);
    // The person can leave during a save: the address of the other page stays.
    if (evaWorkThingOf(window.location.hash) === last) replaceAddress(evaWorkAddressOf(next));
  }, []);
  return (
    <>
      <div className="main-header life-entity-header">
        <BackButton label="Back to Eva's work" text={evaWorkTitle} onClick={() => goUp(evaWorkAddressOf(null))} />
        <div className="header-text">
          <div className="header-title">
            <h1 data-tooltip={thing?.name ?? undefined}>{thing?.name ?? thing?.path.split("/").pop() ?? "\u00a0"}</h1>
          </div>
        </div>
      </div>
      <div className="life-page life-entity">
        <section className="card" aria-label="Thing">
          <ThingView
            path={reference}
            owner="eva"
            version={String(version)}
            onChanged={reload}
            onGuard={noGuard}
            onShown={onShown}
          />
        </section>
      </div>
    </>
  );
}
