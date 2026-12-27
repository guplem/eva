/**
 * The Things of a project or a case, in one card (#1412). A completed Thing stays in its folder, so it hides until
 * the person asks for it. A tap opens the Thing in Files, where its view edits every field. The same card lists
 * Eva's work (#1417): a tap then opens the Thing on the page of Eva's work.
 */
import { useEffect, useState, type ReactElement } from "react";
import type { ThingCard, ThingListAnswer } from "../../../../core/things/thing-requests.ts";
import { api } from "../api/api.ts";
import { followSessionOf, onThingsChanged } from "./things-changes.ts";
import { goTo } from "../ui/back-layers.ts";
import { useShowError } from "../ui/show-error.ts";
import { fileAddressOf } from "../text/file-paths.ts";
import { Icon } from "../ui/icons.tsx";
import { ButtonSpinner, ListSkeleton } from "../ui/Loading.tsx";
import { evaWorkAddressOf, thingsAddressOf } from "../app/navigation.ts";
import { openNextIn } from "./thing-mode.ts";
import type { ThingPlace } from "./thing-place.ts";
import { blockText, shownDate, stateOf } from "./thing-form.ts";

const isEvaWork = (place: ThingPlace): boolean => "owner" in place;

/** The page of a Thing: the page of Eva's work for her Things, or Files for the person's. */
function thingAddressOf(place: ThingPlace, thing: { readonly id: string; readonly path: string }): string {
  // A file with no id yet goes by its path.
  return isEvaWork(place) ? evaWorkAddressOf(thing.id === "" ? thing.path : thing.id) : fileAddressOf(thing.path);
}

export function ThingList({ place }: { readonly place: ThingPlace }): ReactElement {
  // A new object at each render of the parent must not load the list again.
  const key = "folder" in place ? place.folder : null;
  const [finished, setFinished] = useState(false);
  const [list, setList] = useState<ThingListAnswer | "failed" | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let isCurrent = true;
    api.things(key === null ? { owner: "eva" } : { folder: key }, finished).then(
      (found) => {
        if (isCurrent) {
          setList(found);
          // Eva's own Things have her own session, which must not stop the timer of the person's session.
          if (key !== null) followSessionOf(found.things);
        }
      },
      () => {
        if (isCurrent) setList("failed");
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [key, finished, version]);
  // A change from a chat, `eva things` or another page (#1426). The list stays until the new one comes.
  useEffect(() => onThingsChanged(() => setVersion((value) => value + 1)), []);
  const shown = typeof list === "object" && list !== null ? list : null;
  return (
    <section className="card things-card" aria-label={isEvaWork(place) ? "Eva's work" : "Things"}>
      <div className="life-section-head">
        {/* The page of Eva's work already has this title, so it gets no second heading. */}
        {!isEvaWork(place) && <h2>Things</h2>}
        {"folder" in place && (
          // The Things page with only this place, and every filter and sort of the original (#1440).
          <a className="button-link plain" href={thingsAddressOf(place.folder)}>
            <Icon name="search" /> Search
          </a>
        )}
        <label className="check-row things-finished">
          <input type="checkbox" checked={finished} onChange={(event) => setFinished(event.target.checked)} />
          <span>Show completed</span>
        </label>
      </div>
      {list === null && <ListSkeleton label="Loading the Things…" rows={3} />}
      {list === "failed" && (
        <div className="callout danger" role="alert">
          Eva could not read the Things.{" "}
          <button
            onClick={() => {
              setList(null);
              setVersion((value) => value + 1);
            }}
          >
            Try again
          </button>
        </div>
      )}
      {shown !== null && shown.things.length === 0 && <p className="things-empty">{emptyText(place, finished)}</p>}
      {shown !== null && shown.things.length > 0 && (
        <ul className="things-list">
          {shown.things.map((thing) => (
            <ThingRow key={thing.path} thing={thing} href={thingAddressOf(place, thing)} />
          ))}
        </ul>
      )}
      {shown !== null && shown.broken.length > 0 && (
        // Files opens a file with the person's owner, so a broken file of Eva's work has no link.
        <BrokenThings broken={shown.broken} linked={!isEvaWork(place)} />
      )}
      <NewThingForm place={place} />
    </section>
  );
}

/** The Thing files that Eva cannot read, each with the reason. A tap opens the file in Files, to fix its text. */
export function BrokenThings({
  broken,
  linked,
}: {
  readonly broken: readonly { readonly path: string; readonly reason: string }[];
  readonly linked: boolean;
}): ReactElement {
  return (
    <ul className="things-list things-broken" aria-label="Thing files that Eva cannot read">
      {broken.map((each) => (
        <li key={each.path}>
          {linked ? (
            <a className="things-row" href={fileAddressOf(each.path)}>
              {brokenRow(each)}
            </a>
          ) : (
            <div className="things-row">{brokenRow(each)}</div>
          )}
        </li>
      ))}
    </ul>
  );
}

function brokenRow(broken: { readonly path: string; readonly reason: string }): ReactElement {
  return (
    <>
      <Icon name="alert" />
      <span className="things-text">
        <span className="things-name">{broken.path.split("/").pop()}</span>
        <span className="things-why">{broken.reason}</span>
      </span>
    </>
  );
}

function emptyText(place: ThingPlace, finished: boolean): string {
  if (isEvaWork(place))
    return finished
      ? "Eva has no work yet. Add a Thing here, or ask Eva in a chat, such as “Every Friday at 18:00, plan my weekend.”"
      : "Eva has no open work.";
  return finished ? "No Thing here yet." : "No open Thing here.";
}

/** One Thing of a list. [facts] adds a line, such as its place and the days left on the Things page (#1440). */
export function ThingRow({
  thing,
  href,
  facts = [],
}: {
  readonly thing: ThingCard;
  readonly href: string;
  readonly facts?: readonly string[];
}): ReactElement {
  const state = stateOf(thing);
  const why = blockText(thing);
  // A Thing of Eva that the person turned off never runs, so its state says so first, in words.
  const off = thing.evaWork?.enabled === false;
  return (
    <li>
      <a className="things-row" href={href}>
        <Icon name={state.label === "Done" || state.label === "Done for now" ? "check" : "file"} />
        <span className="things-text">
          <span className="things-name">{thing.name ?? thing.path.split("/").pop()}</span>
          {why !== null && <span className="things-why">{why}</span>}
          {/* The facts of the Things page say the days left, so the row does not say the finish twice. */}
          {why === null && thing.finishDate !== null && facts.length === 0 && (
            <span className="things-why">Finish by {shownDate(thing.finishDate)}</span>
          )}
          {facts.length > 0 && <span className="things-why">{facts.join(" · ")}</span>}
        </span>
        {off ? (
          <span className="pill dot idle">Off</span>
        ) : (
          <span className={`pill dot ${state.tone}`}>{state.label}</span>
        )}
      </a>
    </li>
  );
}

/** A name, and the new Thing opens in its form, where the person sets the rest. */
export function NewThingForm({ place }: { readonly place: ThingPlace }): ReactElement {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const showError = useShowError();
  const add = async (): Promise<void> => {
    if (name.trim() === "" || busy) return;
    setBusy(true);
    try {
      const created =
        "folder" in place
          ? await api.changeThing({ action: "create", name: name.trim(), folder: place.folder, form: {} })
          : // A new Thing of Eva starts off: the person writes its prompt and its time rule, then turns it on.
            await api.changeThing({ action: "create", name: name.trim(), form: { enabled: false } }, "eva");
      // The page of Eva's work always shows the form, and Files must not open her Thing in it later.
      if ("folder" in place) openNextIn(created.thing.path, "form");
      goTo(thingAddressOf(place, created.thing));
    } catch (caught) {
      showError(caught);
      setBusy(false);
    }
  };
  return (
    <form
      className="inline-form things-new"
      onSubmit={(event) => {
        event.preventDefault();
        void add();
      }}
    >
      <input
        aria-label="Name of the new Thing"
        placeholder="A new Thing"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <button type="submit" className="primary" aria-disabled={name.trim() === "" || busy} aria-busy={busy}>
        {busy ? <ButtonSpinner /> : <Icon name="plus" />} Add
      </button>
    </form>
  );
}
