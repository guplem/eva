/** The fields of the form of a Thing. The form and the reject dialog show the same ones. */
import { useState, type ReactElement } from "react";
import type { ThingDetails } from "../../../../core/things/thing-requests.ts";
import { Icon } from "../ui/icons.tsx";
import { Segmented } from "../ui/Segmented.tsx";
import { ChoiceChips } from "../settings/SettingsParts.tsx";
import {
  dayChoices,
  durationChoiceOf,
  durationChoices,
  evaWorkModelChoices,
  importanceChoices,
  repetitionUnits,
  waitUnits,
  windowOf,
  windowText,
  type ImportanceLevel,
  type ThingDraft,
} from "./thing-form.ts";

interface FieldProps {
  readonly draft: ThingDraft;
  readonly onChange: (draft: ThingDraft) => void;
}

/** The steps of a run that only a Thing of Eva has (#1417): the model of its chat, a fixed message and a file. */
export function EvaWorkFields({ draft, onChange }: FieldProps): ReactElement {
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

export function DurationField({ draft, onChange }: FieldProps): ReactElement {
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

export function ImportanceField({ draft, onChange }: FieldProps): ReactElement {
  return (
    <ChoiceChips
      label="Importance"
      choices={importanceChoices}
      value={levelOf(draft.importance)}
      onChange={(importance) => onChange({ ...draft, importance })}
    />
  );
}

export function NeedsField({
  draft,
  details,
  onChange,
}: FieldProps & { readonly details: ThingDetails }): ReactElement {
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

export function FrequencyField({ draft, onChange }: FieldProps): ReactElement {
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

export function DatesField({ draft, onChange }: FieldProps): ReactElement {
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

export function ScheduleField({ draft, onChange }: FieldProps): ReactElement {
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

export function DependenciesField({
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
