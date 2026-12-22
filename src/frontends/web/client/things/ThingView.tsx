/**
 * The view of a `.thing.md` file (#1412): its state, why it is blocked, its actions, and a form of every field.
 * The file explorer shows it as the formatted view of the file, so Raw and Edit still show the text. The core reads
 * and checks each value: the form sends only the fields that changed, with the version of the Thing. The page of
 * Eva's work shows the same view for a Thing of Eva, with the fields that only her Things have (#1417).
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import type { ThingCard, ThingDetails } from "../../../../core/things/thing-requests.ts";
import type { ThingsOwner } from "../../../../core/things/thing-scan.ts";
import { api, ApiError } from "../api/api.ts";
import { followSession, onThingsChanged } from "./things-changes.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon, type IconName } from "../ui/icons.tsx";
import { ButtonSpinner, FactsSkeleton, ProgressBar } from "../ui/Loading.tsx";
import { SaveButton } from "../ui/SaveButton.tsx";
import { Segmented } from "../ui/Segmented.tsx";
import { ChoiceChips } from "../settings/SettingsParts.tsx";
import {
  blockText,
  dayChoices,
  draftOf,
  durationChoiceOf,
  durationChoices,
  evaWorkModelChoices,
  formOf,
  importanceChoices,
  promptHint,
  rejectionReasons,
  repetitionUnits,
  shownDate,
  stateOf,
  waitUnits,
  windowOf,
  windowText,
  type ImportanceLevel,
  type RejectionReason,
  type ThingDraft,
} from "./thing-form.ts";
import { useLeaveGuard } from "../ui/UnsavedChangesDialog.tsx";

/** Runs [move] at once, or asks first about the unsaved form of the Thing. */
export type AskFirst = (move: () => void) => void;

export type Problem = { readonly text: string; readonly changed: boolean } | null;

export type ThingChangeBody =
  | { readonly action: "edit" | "reject"; readonly form: ReturnType<typeof formOf> }
  | { readonly action: "complete" | "delete" | "restore" }
  | { readonly action: "uncomplete"; readonly at: string };

export function ThingView({
  path,
  owner = "person",
  version,
  onChanged,
  onGuard,
  onShown,
}: {
  /** The path of the file, or the id of the Thing. */
  readonly path: string;
  /** Whose Thing: the person's, or one of Eva's work. */
  readonly owner?: ThingsOwner;
  /** The version of the file that the file explorer holds. A new one loads the Thing again. */
  readonly version: string;
  /** After each change: the file explorer reads the file again, at its new path after a rename. */
  readonly onChanged: (path: string) => void;
  /** Gets the question about the unsaved form, or null with none, so Raw and Edit of Files ask first. */
  readonly onGuard: (ask: AskFirst | null) => void;
  /** Gets each Thing that the view shows, such as for the title of its page. */
  readonly onShown?: (thing: ThingCard) => void;
}): ReactElement {
  const [details, setDetails] = useState<ThingDetails | "failed" | null>(null);
  const [problem, setProblem] = useState<{ readonly text: string; readonly changed: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loads, setLoads] = useState(0);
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
        if (!isCurrent) return;
        setDetails("failed");
        setProblem({ text: caught instanceof Error ? caught.message : String(caught), changed: false });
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
  const shownVersion = details !== null && details !== "failed" ? details.version : null;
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
  const shownThing = details !== null && details !== "failed" ? details.thing : null;
  useEffect(() => {
    if (shownThing !== null) onShown?.(shownThing);
  }, [shownThing, onShown]);

  if (details === null) return <FactsSkeleton label="Loading the Thing…" rows={6} />;
  if (details === "failed")
    return (
      <div role="alert" className="callout danger callout-action files-problem">
        <span>
          {problem?.text ?? "Eva could not read this Thing."}{" "}
          {owner === "eva" ? "Fix its file in the vault, or ask Eva to." : "Choose Raw to read its text."}
        </span>
        <button onClick={() => setLoads((value) => value + 1)}>Try again</button>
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
      key={details.version}
      details={details}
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
  busy,
  problem,
  onLoadAgain,
  onGuard,
  run,
}: {
  readonly details: ThingDetails;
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
      {!thing.deleted && (
        <form
          className="thing-form"
          aria-label="Fields of the Thing"
          onSubmit={(event) => {
            event.preventDefault();
            if (unsaved) void save();
          }}
        >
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
      <Completions details={details} busy={busy} run={act} />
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

/** A button of one action of a Thing: a spinner while it runs, and every action off meanwhile. */
export function ActionButton({
  name,
  busy,
  icon,
  className,
  onClick,
  children,
}: {
  readonly name: string;
  readonly busy: string | null;
  readonly icon: IconName;
  readonly className?: string;
  readonly onClick: () => Promise<boolean>;
  readonly children: string;
}): ReactElement {
  return (
    <button
      type="button"
      className={className}
      disabled={busy !== null}
      aria-busy={busy === name}
      onClick={() => void onClick()}
    >
      {busy === name ? <ButtonSpinner /> : <Icon name={icon} />} {children}
    </button>
  );
}

interface FieldProps {
  readonly draft: ThingDraft;
  readonly onChange: (draft: ThingDraft) => void;
}

/** The steps of a run that only a Thing of Eva has (#1417): the model of its chat, a fixed message and a file. */
function EvaWorkFields({ draft, onChange }: FieldProps): ReactElement {
  return (
    <>
      <ChoiceChips
        label="Model"
        hint="The model of the chat of each run. Default is the model of new chats."
        choices={evaWorkModelChoices}
        value={draft.model}
        onChange={(model) => onChange({ ...draft, model })}
      />
      <label className="field">
        <span className="field-label">Fixed message</span>
        <span className="field-hint">Eva sends it first, as it is, with no model.</span>
        <textarea
          rows={2}
          value={draft.text}
          placeholder="Drink water."
          onChange={(event) => onChange({ ...draft, text: event.target.value })}
        />
      </label>
      <label className="field">
        <span className="field-label">File to send</span>
        <span className="field-hint">A file of your vault, from its root, such as Notes/Plan.md.</span>
        <input value={draft.file} onChange={(event) => onChange({ ...draft, file: event.target.value })} />
      </label>
    </>
  );
}

function DurationField({ draft, onChange }: FieldProps): ReactElement {
  const minutes = (text: string): number => {
    let total = 0;
    for (const [, count, unit] of text.matchAll(/(\d+)\s*(d|h|m)/gu))
      total += Number(count) * (unit === "d" ? 1440 : unit === "h" ? 60 : 1);
    return total;
  };
  const chosen = durationChoiceOf(minutes(draft.durationMin), minutes(draft.durationMax));
  return (
    <div className="field">
      <span className="field-label">Duration</span>
      <Segmented
        label="Duration"
        value={chosen?.label ?? ""}
        choices={durationChoices.map((choice) => ({ value: choice.label, label: choice.label }))}
        onChange={(label) => {
          const picked = durationChoices.find((choice) => choice.label === label);
          if (picked !== undefined) onChange({ ...draft, durationMin: picked.min, durationMax: picked.max });
        }}
      />
      <div className="thing-pair">
        <label className="field">
          <span className="field-label">At least</span>
          <input
            value={draft.durationMin}
            onChange={(event) => onChange({ ...draft, durationMin: event.target.value })}
          />
        </label>
        <label className="field">
          <span className="field-label">At most</span>
          <input
            value={draft.durationMax}
            onChange={(event) => onChange({ ...draft, durationMax: event.target.value })}
          />
        </label>
      </div>
      <span className="field-hint">Such as 45m or 1h 30m.</span>
    </div>
  );
}

const levelOf = (importance: string): ImportanceLevel => {
  const level = importanceChoices.find((choice) => choice.value === importance);
  if (level !== undefined) return level.value;
  const value = Number(importance);
  if (value < 0.25) return "negligible";
  if (value < 0.5) return "desirable";
  return value < 0.75 ? "mandatory" : "critical";
};

function ImportanceField({ draft, onChange }: FieldProps): ReactElement {
  return (
    <ChoiceChips
      label="Importance"
      choices={importanceChoices}
      value={levelOf(draft.importance)}
      onChange={(importance) => onChange({ ...draft, importance })}
    />
  );
}

function NeedsField({ draft, details, onChange }: FieldProps & { readonly details: ThingDetails }): ReactElement {
  const [added, setAdded] = useState("");
  const known = details.needs.map((need) => need.name);
  // A Need of the Thing that the list does not hold still shows, so a save never drops it by surprise.
  const names = [...known, ...draft.needs.filter((need) => !known.some((name) => same(name, need)))];
  const add = (): void => {
    const name = added.trim();
    if (name === "") return;
    if (!draft.needs.some((need) => same(need, name))) onChange({ ...draft, needs: [...draft.needs, name] });
    setAdded("");
  };
  return (
    <div className="thing-needs">
      {names.length > 0 && (
        <ChoiceChips
          label="Needs"
          hint="A Need is a condition that must be met, such as “At home”."
          multiple
          choices={names.map((name) => ({ value: name, label: name }))}
          value={names.filter((name) => draft.needs.some((need) => same(need, name)))}
          // A Need keeps the spelling of the Thing, so one tap changes no other Need in the file.
          onChange={(needs) =>
            onChange({ ...draft, needs: needs.map((name) => draft.needs.find((need) => same(need, name)) ?? name) })
          }
        />
      )}
      <div className="field">
        {names.length === 0 && <span className="field-label">Needs</span>}
        <div className="inline-form">
          <input
            aria-label="A new Need"
            placeholder="A new Need, such as “No rain”"
            value={added}
            onChange={(event) => setAdded(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              add();
            }}
          />
          <button type="button" onClick={add} aria-disabled={added.trim() === ""}>
            <Icon name="plus" /> Add
          </button>
        </div>
      </div>
    </div>
  );
}

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

function FrequencyField({ draft, onChange }: FieldProps): ReactElement {
  return (
    <div className="field">
      <span className="field-label">Frequency</span>
      <div className="thing-pair">
        <label className="field">
          <span className="field-label">Times</span>
          <input
            type="number"
            min={1}
            inputMode="numeric"
            value={draft.repetitions}
            onChange={(event) => onChange({ ...draft, repetitions: event.target.value })}
          />
        </label>
        <label className="field">
          <span className="field-label">How often</span>
          <select
            value={draft.repetitionsUnit}
            onChange={(event) => onChange({ ...draft, repetitionsUnit: event.target.value })}
          >
            {repetitionUnits.map((unit) => (
              <option key={unit.value} value={unit.value}>
                {unit.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="thing-pair">
        <label className="field">
          <span className="field-label">Wait after each time</span>
          <input
            type="number"
            min={0}
            inputMode="numeric"
            value={draft.wait}
            onChange={(event) => onChange({ ...draft, wait: event.target.value })}
          />
        </label>
        <label className="field">
          <span className="field-label">Unit of the wait</span>
          <select value={draft.waitUnit} onChange={(event) => onChange({ ...draft, waitUnit: event.target.value })}>
            {waitUnits.map((unit) => (
              <option key={unit.value} value={unit.value}>
                {unit.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}

function DatesField({ draft, onChange }: FieldProps): ReactElement {
  return (
    <div className="thing-pair">
      {(["startDate", "finishDate"] as const).map((key) => (
        <label className="field" key={key}>
          <span className="field-label">{key === "startDate" ? "Start" : "Finish"}</span>
          <span className="inline-form">
            <input
              type="datetime-local"
              value={draft[key]}
              onChange={(event) => onChange({ ...draft, [key]: event.target.value })}
            />
            {draft[key] !== "" && (
              <button
                type="button"
                className="ghost"
                aria-label={`Clear the ${key === "startDate" ? "start" : "finish"}`}
                onClick={() => onChange({ ...draft, [key]: "" })}
              >
                <Icon name="x" />
              </button>
            )}
          </span>
        </label>
      ))}
    </div>
  );
}

function ScheduleField({ draft, onChange }: FieldProps): ReactElement {
  const windows = draft.weeklySchedule.map(windowOf);
  const set = (index: number, next: ReturnType<typeof windowOf> | null): void => {
    const all = windows.flatMap((window, at) => (at !== index ? [window] : next === null ? [] : [next]));
    onChange({ ...draft, weeklySchedule: all.map(windowText) });
  };
  return (
    <div className="field thing-schedule">
      <span className="field-label">Weekly schedule</span>
      <span className="field-hint">The hours when it can be done. With none, it can be done at any time.</span>
      {windows.map((window, index) => (
        <div className="thing-window" key={index}>
          <ChoiceChips
            label={`Days of hours ${String(index + 1)}`}
            multiple
            choices={dayChoices}
            value={window.days}
            onChange={(days) => set(index, { ...window, days: days })}
          />
          <div className="inline-form">
            <input
              type="time"
              aria-label="From"
              value={window.start}
              onChange={(event) => set(index, { ...window, start: event.target.value })}
            />
            <input
              type="time"
              aria-label="To"
              value={window.end}
              onChange={(event) => set(index, { ...window, end: event.target.value })}
            />
            <button type="button" className="ghost" onClick={() => set(index, null)}>
              <Icon name="trash" /> Remove
            </button>
          </div>
        </div>
      ))}
      <div>
        <button
          type="button"
          onClick={() =>
            onChange({
              ...draft,
              weeklySchedule: [...draft.weeklySchedule, "mon,tue,wed,thu,fri 09:00-17:00"],
            })
          }
        >
          <Icon name="plus" /> Add hours
        </button>
      </div>
    </div>
  );
}

function DependenciesField({
  draft,
  details,
  onChange,
}: FieldProps & { readonly details: ThingDetails }): ReactElement {
  const nameOf = (id: string): string =>
    details.others.find((other) => other.id === id)?.name ??
    details.thing.dependencies.find((dependency) => dependency.thingId === id)?.name ??
    id;
  const free = details.others.filter(
    (other) => !draft.dependencies.some((dependency) => dependency.thingId === other.id),
  );
  return (
    <div className="field thing-dependencies">
      <span className="field-label">Done first</span>
      <span className="field-hint">The Things to finish before this one.</span>
      {draft.dependencies.map((dependency, index) => (
        <div className="inline-form" key={dependency.thingId}>
          <span className="thing-dependency-name">{nameOf(dependency.thingId)}</span>
          <select
            aria-label={`What ${nameOf(dependency.thingId)} needs`}
            value={dependency.completionCriteria}
            onChange={(event) =>
              onChange({
                ...draft,
                dependencies: draft.dependencies.map((each, at) =>
                  at === index
                    ? { ...each, completionCriteria: event.target.value as typeof each.completionCriteria }
                    : each,
                ),
              })
            }
          >
            <option value="temporallyFinished">Done this time</option>
            <option value="fullyFinished">Done for good</option>
          </select>
          <button
            type="button"
            className="ghost"
            aria-label={`Remove ${nameOf(dependency.thingId)}`}
            onClick={() => onChange({ ...draft, dependencies: draft.dependencies.filter((_, at) => at !== index) })}
          >
            <Icon name="trash" />
          </button>
        </div>
      ))}
      {free.length > 0 && (
        <select
          aria-label="Add a Thing to do first"
          value=""
          onChange={(event) =>
            event.target.value !== "" &&
            onChange({
              ...draft,
              dependencies: [
                ...draft.dependencies,
                { thingId: event.target.value, completionCriteria: "temporallyFinished" },
              ],
            })
          }
        >
          <option value="">Add a Thing to do first…</option>
          {free.map((other) => (
            <option key={other.id} value={other.id}>
              {other.name ?? other.path}
            </option>
          ))}
        </select>
      )}
    </div>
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

/** The reasons of the original rejection page. A reason changes one part of the Thing, and the Thing is rejected. */
export function RejectDialog({
  details,
  busy,
  problem,
  onClose,
  run,
}: {
  readonly details: ThingDetails;
  readonly busy: string | null;
  readonly problem: Problem;
  readonly onClose: () => void;
  readonly run: (name: string, change: ThingChangeBody) => Promise<boolean>;
}): ReactElement {
  const { thing } = details;
  const [reason, setReason] = useState<RejectionReason | null>(null);
  const [draft, setDraft] = useState<ThingDraft>(() => draftOf(thing));
  const field: Readonly<Record<Exclude<RejectionReason, "status">, ReactElement>> = {
    need: <NeedsField draft={draft} details={details} onChange={setDraft} />,
    dependency: <DependenciesField draft={draft} details={details} onChange={setDraft} />,
    time: <DurationField draft={draft} onChange={setDraft} />,
    schedule: <ScheduleField draft={draft} onChange={setDraft} />,
    frequency: <FrequencyField draft={draft} onChange={setDraft} />,
    importance: <ImportanceField draft={draft} onChange={setDraft} />,
  };
  return (
    <Dialog
      label={`Reject ${thing.name ?? "this Thing"}`}
      onClose={onClose}
      closeLabel="Cancel"
      closeDisabled={busy !== null}
    >
      <h2>Why not now?</h2>
      <p className="field-hint">
        Eva rejects the Thing for now, and it comes back later. When it is the active Thing, it stops being active.
      </p>
      <div className="thing-reasons" role="group" aria-label="Reason">
        {rejectionReasons.map((each) => (
          <div key={each.value} className="thing-reason">
            <button
              type="button"
              aria-expanded={reason === each.value}
              className="thing-reason-head"
              onClick={() => {
                setReason(each.value);
                setDraft(draftOf(thing));
              }}
            >
              <strong>{each.title}</strong>
              <span>{each.hint}</span>
            </button>
            {reason === each.value && each.value !== "status" && (
              <div className="thing-reason-body">{field[each.value]}</div>
            )}
            {reason === each.value && each.value === "status" && (
              <div className="thing-reason-body button-row">
                <ActionButton
                  name="complete"
                  busy={busy}
                  icon="check"
                  className="primary"
                  onClick={() => run("complete", { action: "complete" })}
                >
                  Complete
                </ActionButton>
                <ActionButton
                  name="delete"
                  busy={busy}
                  icon="trash"
                  className="danger"
                  onClick={() => run("delete", { action: "delete" })}
                >
                  Delete
                </ActionButton>
              </div>
            )}
          </div>
        ))}
      </div>
      {problem !== null && (
        <div role="alert" className="callout danger">
          {problem.text}
        </div>
      )}
      {reason !== null && reason !== "status" && (
        <div className="button-row">
          <ActionButton
            name="reject"
            busy={busy}
            icon="x"
            className="primary"
            onClick={() => run("reject", { action: "reject", form: formOf(thing, draft) })}
          >
            Reject
          </ActionButton>
        </div>
      )}
      {busy !== null && <ProgressBar label="Eva changes the Thing." />}
    </Dialog>
  );
}
