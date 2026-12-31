/**
 * The view of a `.thing.md` file (#1412): its state, why it is blocked, its actions, and its fields. The file explorer
 * shows the fields as a page to read or as a form (#1570). Raw and Edit show the text of the file. The core reads
 * and checks each value: the form sends only the fields that changed, with the version of the Thing. The page of
 * Eva's work shows the same view for a Thing of Eva, with the fields that only her Things have (#1417).
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import type { ThingCard, ThingDetails } from "../../../../core/things/thing-requests.ts";
import type { ThingsOwner } from "../../../../core/things/thing-scan.ts";
import { api, ApiError } from "../api/api.ts";
import { followSession, onThingsChanged } from "./things-changes.ts";
import { Icon } from "../ui/icons.tsx";
import { ButtonSpinner, FactsSkeleton, ProgressBar } from "../ui/Loading.tsx";
import { SaveButton } from "../ui/SaveButton.tsx";
import { blockText, draftOf, formOf, promptHint, shownDate, stateOf, type ThingDraft } from "./thing-form.ts";
import { useLeaveGuard } from "../ui/UnsavedChangesDialog.tsx";
import type { Problem, ThingChangeBody } from "./thing-change.ts";
import { ActionButton } from "./ActionButton.tsx";
import {
  EvaWorkFields,
  DurationField,
  ImportanceField,
  NeedsField,
  FrequencyField,
  DatesField,
  ScheduleField,
  DependenciesField,
} from "./ThingFields.tsx";
import { RejectDialog } from "./RejectDialog.tsx";
import { ThingFacts } from "./ThingFacts.tsx";
import type { FileMode } from "./thing-mode.ts";

/** Runs [move] at once, or asks first about the unsaved form of the Thing. */
export type AskFirst = (move: () => void) => void;

export function ThingView({
  path,
  owner = "person",
  mode = "form",
  version,
  onChanged,
  onGuard,
  onShown,
}: {
  /** The path of the file, or the id of the Thing. */
  readonly path: string;
  /** Whose Thing: the person's, or one of Eva's work. */
  readonly owner?: ThingsOwner;
  /** The page to read, or the form. Eva's work has only the form. */
  readonly mode?: Exclude<FileMode, "raw">;
  /** The version of the file that the file explorer holds. A new one loads the Thing again. */
  readonly version: string;
  /** After each change: the file explorer reads the file again, at its new path after a rename. */
  readonly onChanged: (path: string) => void;
  /** Gets the question about the unsaved form, or null with none, so Raw and Edit of Files ask first. */
  readonly onGuard: (ask: AskFirst | null) => void;
  /** Gets each Thing that the view shows, such as for the title of its page. */
  readonly onShown?: (thing: ThingCard) => void;
}): ReactElement {
  /** The Thing, or why Eva could not read it. The error of a read lives here, so the next read replaces it. */
  const [details, setDetails] = useState<ThingDetails | Error | null>(null);
  const [problem, setProblem] = useState<{ readonly text: string; readonly changed: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loads, setLoads] = useState(0);
  // An error belongs to the mode that shows it. An action that still runs goes on in the next mode, with its progress
  // and its error. A Thing that changed elsewhere loads again, because its Load again button goes away.
  const [problemMode, setProblemMode] = useState(mode);
  if (mode !== problemMode) {
    setProblemMode(mode);
    setProblem(null);
    if (problem?.changed === true) setLoads((value) => value + 1);
  }
  // A new file loads the Thing again. The page keeps its key while the Thing is the same, such as after Eva writes
  // its calendar event, so a form that the person types in stays.
  useEffect(() => {
    let isCurrent = true;
    api.thing(path, owner).then(
      (found) => {
        if (isCurrent) {
          setDetails(found);
          if (owner !== "eva") followSession(found.thing.sessionMinutesLeft);
        }
      },
      (caught: unknown) => {
        if (isCurrent) setDetails(caught instanceof Error ? caught : new Error(String(caught)));
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [path, owner, version, loads]);
  // Whether the form holds a change that the person did not save yet.
  const unsaved = useRef(false);
  // Eva sends the event of a save before its answer: the view must not take its own save for a change elsewhere.
  const saving = useRef(false);
  // The version of the newest Thing that this view knows. A save knows its version before React shows it.
  const newest = useRef<string | null>(null);
  const guard = useCallback(
    (ask: AskFirst | null) => {
      unsaved.current = ask !== null;
      onGuard(ask);
    },
    [onGuard],
  );
  // A change from a chat, `eva things` or another page (#1426). Files reads the newer file, as after Load again, so
  // Raw and Edit show it too. A form that the person types in stays: the view says that the Thing changed instead.
  const shownVersion = details !== null && !(details instanceof Error) ? details.version : null;
  useEffect(() => {
    if (shownVersion === null) return undefined;
    newest.current = shownVersion;
    let isCurrent = true;
    const stop = onThingsChanged(() => {
      api.thing(path, owner).then(
        (found) => {
          if (!isCurrent || saving.current) return;
          // The same file can change its state, such as when the session ends (#1452). The form keeps what the person types.
          if (found.version === newest.current) {
            setDetails(found);
            if (owner !== "eva") followSession(found.thing.sessionMinutesLeft);
            return;
          }
          if (unsaved.current)
            setProblem({ text: "This Thing changed. Load it again to see the change.", changed: true });
          else onChanged(path);
        },
        // A Thing that moved or went away: Files shows its own state.
        () => undefined,
      );
    });
    return () => {
      isCurrent = false;
      stop();
    };
  }, [path, owner, shownVersion, onChanged]);
  const shownThing = details !== null && !(details instanceof Error) ? details.thing : null;
  useEffect(() => {
    if (shownThing !== null) onShown?.(shownThing);
  }, [shownThing, onShown]);

  if (details === null) return <FactsSkeleton label="Loading the Thing…" rows={6} />;
  if (details instanceof Error)
    return (
      <div role="alert" className="callout danger callout-action files-problem">
        <span>
          {details.message}{" "}
          {owner === "eva" ? "Fix its file in the vault, or ask Eva to." : "Choose Raw to read its text."}
        </span>
        <button
          onClick={() => {
            // An older error, such as of a Complete that failed, must not come back with the Thing.
            setProblem(null);
            setLoads((value) => value + 1);
          }}
        >
          Try again
        </button>
      </div>
    );

  const run = async (name: string, change: ThingChangeBody): Promise<boolean> => {
    setBusy(name);
    setProblem(null);
    saving.current = true;
    try {
      const changed = await api.changeThing(
        { ...change, reference: details.thing.path, version: details.version },
        owner,
      );
      newest.current = changed.version;
      setDetails(changed);
      onChanged(changed.thing.path);
      return true;
    } catch (caught) {
      const changed = caught instanceof ApiError && caught.code === "file_changed";
      setProblem({ text: caught instanceof Error ? caught.message : String(caught), changed });
      return false;
    } finally {
      saving.current = false;
      setBusy(null);
    }
  };
  // Files reads the newer file, and its new version loads the Thing again.
  const loadAgain = (): void => {
    setProblem(null);
    onChanged(details.thing.path);
  };
  return (
    <ThingPage
      // A new mode starts from the Thing, so a discarded change of the form never comes back.
      key={`${details.version}:${mode}`}
      details={details}
      mode={mode}
      busy={busy}
      problem={problem}
      onLoadAgain={loadAgain}
      onGuard={guard}
      run={run}
    />
  );
}

function ThingPage({
  details,
  mode,
  busy,
  problem,
  onLoadAgain,
  onGuard,
  run,
}: {
  readonly details: ThingDetails;
  readonly mode: Exclude<FileMode, "raw">;
  readonly busy: string | null;
  readonly problem: Problem;
  readonly onLoadAgain: () => void;
  readonly onGuard: (ask: AskFirst | null) => void;
  readonly run: (name: string, change: ThingChangeBody) => Promise<boolean>;
}): ReactElement {
  const { thing } = details;
  const [draft, setDraft] = useState<ThingDraft>(() => draftOf(thing));
  const [rejecting, setRejecting] = useState(false);
  const form = formOf(thing, draft);
  const unsaved = Object.keys(form).length > 0;
  const save = (): Promise<boolean> => run("save", { action: "edit", form });
  const askFirst = useLeaveGuard(unsaved, save);
  useEffect(() => {
    onGuard(unsaved ? askFirst : null);
    return () => onGuard(null);
  }, [unsaved, askFirst, onGuard]);
  const [notice, setNotice] = useState<string | null>(null);
  // An action loads the new Thing, which would drop the unsaved form.
  const act = (name: string, change: ThingChangeBody): Promise<boolean> => {
    if (unsaved) {
      setNotice("Save or cancel your changes first.");
      return Promise.resolve(false);
    }
    setNotice(null);
    return run(name, change);
  };
  const state = stateOf(thing);
  const why = blockText(thing);
  const done = thing.completion === "fullyFinished";
  const { evaWork } = thing;
  return (
    <div className="thing-view">
      {mode === "formatted" && <h2 className="thing-title">{thing.name ?? thing.path.split("/").pop()}</h2>}
      <section className="thing-state" aria-label="State">
        <div className="thing-state-head">
          <span className={`pill dot ${state.tone}`}>{state.label}</span>
          {thing.active && <span className="pill live">Active now</span>}
          {evaWork !== null && !thing.deleted && (
            <span className="thing-switch">
              <button
                type="button"
                className="toggle"
                role="switch"
                aria-checked={evaWork.enabled}
                aria-busy={busy === "enabled"}
                disabled={busy !== null}
                aria-label={`Run ${thing.name ?? "this Thing"}`}
                onClick={() => void act("enabled", { action: "edit", form: { enabled: !evaWork.enabled } })}
              />
              <span aria-hidden="true">{evaWork.enabled ? "On" : "Off"}</span>
            </span>
          )}
        </div>
        {evaWork?.enabled === false && !thing.deleted && (
          <p className="things-why">It is off: Eva does not run it until you turn it on.</p>
        )}
        {why !== null && (
          <div className="callout warning" role="status">
            {why}
          </div>
        )}
        {notice !== null && unsaved && (
          <div role="status" className="callout warning">
            {notice}
          </div>
        )}
        {problem !== null && (
          <div role="alert" className="callout danger callout-action">
            <span>{problem.text}</span>
            {problem.changed && <button onClick={onLoadAgain}>Load again</button>}
          </div>
        )}
        {thing.deleted ? (
          <div className="button-row">
            <span className="things-why">This Thing is deleted. Eva erases it 30 days after the deletion.</span>
            <ActionButton
              name="restore"
              busy={busy}
              icon="restart"
              onClick={() => act("restore", { action: "restore" })}
            >
              Restore
            </ActionButton>
          </div>
        ) : (
          <div className="button-row thing-actions">
            {!done && (
              <ActionButton
                name="complete"
                busy={busy}
                icon="check"
                className="primary"
                onClick={() => act("complete", { action: "complete" })}
              >
                Complete
              </ActionButton>
            )}
            {/* A rejection is for the person's own Things: Eva's work has no one who rejects it. */}
            {!done && evaWork === null && (
              <button
                aria-disabled={unsaved}
                disabled={busy !== null}
                onClick={() => (unsaved ? setNotice("Save or cancel your changes first.") : setRejecting(true))}
              >
                <Icon name="x" /> Reject
              </button>
            )}
            <ActionButton
              name="delete"
              busy={busy}
              icon="trash"
              className="danger"
              onClick={() => act("delete", { action: "delete" })}
            >
              Delete
            </ActionButton>
          </div>
        )}
        {busy !== null && busy !== "save" && <ProgressBar label="Eva changes the Thing." />}
      </section>
      {mode === "formatted" && <ThingFacts details={details} />}
      {mode === "form" && !thing.deleted && (
        <form
          className="thing-form"
          aria-label="Fields of the Thing"
          onSubmit={(event) => {
            event.preventDefault();
            if (unsaved) void save();
          }}
        >
          {/* The answer of a save starts the form again from the saved Thing, so text typed meanwhile would be lost. */}
          <fieldset className="card-fields" disabled={busy !== null}>
            <label className="field">
              <span className="field-label">Name</span>
              <input
                value={draft.name}
                readOnly={!details.editable.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
              {!details.editable.name && <ReadOnlyHint />}
            </label>
            <label className="field">
              <span className="field-label">{evaWork === null ? "Description" : "Prompt"}</span>
              {evaWork !== null && <span className="field-hint">{promptHint(evaWork)}</span>}
              <textarea
                rows={evaWork === null ? 3 : 6}
                value={draft.description}
                readOnly={!details.editable.description}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              />
              {!details.editable.description && <ReadOnlyHint />}
            </label>
            {evaWork !== null && <EvaWorkFields draft={draft} onChange={setDraft} />}
            <DurationField draft={draft} onChange={setDraft} />
            <ImportanceField draft={draft} onChange={setDraft} />
            <NeedsField draft={draft} details={details} onChange={setDraft} />
            <FrequencyField draft={draft} onChange={setDraft} />
            <DatesField draft={draft} onChange={setDraft} />
            <ScheduleField draft={draft} onChange={setDraft} />
            <DependenciesField draft={draft} details={details} onChange={setDraft} />
          </fieldset>
          <div className="button-row">
            <button type="button" className="ghost" disabled={!unsaved} onClick={() => setDraft(draftOf(thing))}>
              Cancel
            </button>
            <SaveButton className="primary" onSave={save} disabled={!unsaved || busy !== null}>
              Save
            </SaveButton>
          </div>
        </form>
      )}
      {mode === "form" && <Completions details={details} busy={busy} run={act} />}
      {rejecting && (
        <RejectDialog
          details={details}
          busy={busy}
          problem={problem}
          onClose={() => setRejecting(false)}
          run={async (name, change) => {
            const ok = await run(name, change);
            if (ok) setRejecting(false);
            return ok;
          }}
        />
      )}
    </div>
  );
}

function ReadOnlyHint(): ReactElement {
  return (
    <span className="field-hint">
      <Icon name="lock" /> Read only: Eva hid a secret in it. Ask Eva in a chat to change it.
    </span>
  );
}

function Completions({
  details,
  busy,
  run,
}: {
  readonly details: ThingDetails;
  readonly busy: string | null;
  readonly run: (name: string, change: ThingChangeBody) => Promise<boolean>;
}): ReactElement | null {
  const dates = details.thing.completionDates;
  if (dates.length === 0) return null;
  return (
    <section className="thing-completions" aria-label="Completions">
      <h3>Completions</h3>
      <ul>
        {[...dates].reverse().map((date) => (
          <li key={date}>
            <span>{shownDate(date)}</span>
            <button
              type="button"
              className="ghost"
              disabled={busy !== null}
              aria-label={`Remove the completion of ${shownDate(date)}`}
              onClick={() => void run(`uncomplete:${date}`, { action: "uncomplete", at: date })}
            >
              {busy === `uncomplete:${date}` ? <ButtonSpinner /> : <Icon name="x" />} Remove
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
