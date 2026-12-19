/**
 * The Things of a project or a case, in one card (#1412). A completed Thing stays in its folder, so it hides until
 * the person asks for it. A tap opens the Thing in Files, where its view edits every field.
 */
import { useEffect, useState, type ReactElement } from "react";
import type { ThingCard, ThingListAnswer } from "../../../core/things/thing-requests.ts";
import { api } from "./api.ts";
import { onThingsChanged } from "./things-changes.ts";
import { goTo } from "./back-layers.ts";
import { useShowError } from "./error-toast.tsx";
import { fileAddressOf } from "./file-paths.ts";
import { Icon } from "./icons.tsx";
import { ButtonSpinner, ListSkeleton } from "./Loading.tsx";
import { blockText, shownDate, stateOf } from "./thing-form.ts";

export function ThingList({ folder }: { readonly folder: string }): ReactElement {
  const [finished, setFinished] = useState(false);
  const [list, setList] = useState<ThingListAnswer | "failed" | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let isCurrent = true;
    api.things(folder, finished).then(
      (found) => {
        if (isCurrent) setList(found);
      },
      () => {
        if (isCurrent) setList("failed");
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [folder, finished, version]);
  // A change from a chat, `eva things` or another page (#1426). The list stays until the new one comes.
  useEffect(() => onThingsChanged(() => setVersion((value) => value + 1)), []);
  const shown = typeof list === "object" && list !== null ? list : null;
  return (
    <section className="card things-card" aria-label="Things">
      <div className="life-section-head">
        <h2>Things</h2>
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
      {shown !== null && shown.things.length === 0 && (
        <p className="things-empty">{finished ? "No Thing here yet." : "No open Thing here."}</p>
      )}
      {shown !== null && shown.things.length > 0 && (
        <ul className="things-list">
          {shown.things.map((thing) => (
            <ThingRow key={thing.path} thing={thing} />
          ))}
        </ul>
      )}
      {shown !== null && shown.broken.length > 0 && (
        <ul className="things-list things-broken" aria-label="Thing files that Eva cannot read">
          {shown.broken.map((broken) => (
            <li key={broken.path}>
              <a className="things-row" href={fileAddressOf(broken.path)}>
                <Icon name="alert" />
                <span className="things-text">
                  <span className="things-name">{broken.path.split("/").pop()}</span>
                  <span className="things-why">{broken.reason}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
      <NewThingForm folder={folder} />
    </section>
  );
}

function ThingRow({ thing }: { readonly thing: ThingCard }): ReactElement {
  const state = stateOf(thing);
  const why = blockText(thing);
  return (
    <li>
      <a className="things-row" href={fileAddressOf(thing.path)}>
        <Icon name={state.label === "Done" || state.label === "Done for now" ? "check" : "file"} />
        <span className="things-text">
          <span className="things-name">{thing.name ?? thing.path.split("/").pop()}</span>
          {why !== null && <span className="things-why">{why}</span>}
          {why === null && thing.finishDate !== null && (
            <span className="things-why">Finish by {shownDate(thing.finishDate)}</span>
          )}
        </span>
        <span className={`pill dot ${state.tone}`}>{state.label}</span>
      </a>
    </li>
  );
}

/** A name, and the new Thing opens in its view, where the person sets the rest. */
function NewThingForm({ folder }: { readonly folder: string }): ReactElement {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const showError = useShowError();
  const add = async (): Promise<void> => {
    if (name.trim() === "" || busy) return;
    setBusy(true);
    try {
      const created = await api.changeThing({ action: "create", name: name.trim(), folder, form: {} });
      goTo(fileAddressOf(created.thing.path));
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
