/**
 * The words and the form of the Thing view (#1412). The core reads and checks each value: this module only turns a
 * Thing into the texts of the form, and the changed fields back into the form that the core reads.
 */
import type { ThingBlockReason, TimePeriod } from "../../../../core/things/engine/models.ts";
import type { ThingCard, ThingForm } from "../../../../core/things/thing-requests.ts";
import type { ThingStateFacts } from "../../../../core/things/thing-states.ts";
import { modelAliases, modelTierName } from "../../../../shared/engine-port.ts";

export type ImportanceLevel = "negligible" | "desirable" | "mandatory" | "critical";

export const importanceChoices: readonly { readonly value: ImportanceLevel; readonly label: string }[] = [
  { value: "negligible", label: "Negligible" },
  { value: "desirable", label: "Desirable" },
  { value: "mandatory", label: "Mandatory" },
  { value: "critical", label: "Critical" },
];

export const repetitionUnits: readonly { readonly value: TimePeriod; readonly label: string }[] = [
  { value: "total", label: "in total" },
  { value: "anyTime", label: "at any time" },
  { value: "hour", label: "each hour" },
  { value: "day", label: "each day" },
  { value: "week", label: "each week" },
  { value: "month", label: "each month" },
  { value: "year", label: "each year" },
];

export const waitUnits: readonly { readonly value: TimePeriod; readonly label: string }[] = [
  { value: "minute", label: "minutes" },
  { value: "hour", label: "hours" },
  { value: "day", label: "days" },
  { value: "week", label: "weeks" },
  { value: "month", label: "months" },
  { value: "year", label: "years" },
];

export const dayChoices = [
  { value: "mon", label: "Mon" },
  { value: "tue", label: "Tue" },
  { value: "wed", label: "Wed" },
  { value: "thu", label: "Thu" },
  { value: "fri", label: "Fri" },
  { value: "sat", label: "Sat" },
  { value: "sun", label: "Sun" },
] as const;

export type DayName = (typeof dayChoices)[number]["value"];

export interface ScheduleWindow {
  readonly days: readonly DayName[];
  /** `HH:MM`, wall-clock time in the person's zone. */
  readonly start: string;
  readonly end: string;
}

export interface Dependency {
  readonly thingId: string;
  readonly completionCriteria: "fullyFinished" | "temporallyFinished";
}

/** The form as texts. A date is `YYYY-MM-DDTHH:MM` in the person's zone, or empty for none. */
export interface ThingDraft {
  readonly name: string;
  readonly description: string;
  /** A level, or the number of an importance that is no level. */
  readonly importance: string;
  readonly durationMin: string;
  readonly durationMax: string;
  readonly startDate: string;
  readonly finishDate: string;
  readonly repetitions: string;
  readonly repetitionsUnit: string;
  readonly wait: string;
  readonly waitUnit: string;
  readonly weeklySchedule: readonly string[];
  readonly needs: readonly string[];
  readonly dependencies: readonly Dependency[];
  /** The fields of Eva's work (#1417). Empty for the default model, or for no text or file. */
  readonly model: string;
  readonly text: string;
  readonly file: string;
}

/** The model of a run of Eva's work: the default model of new chats, or one tier. */
export const evaWorkModelChoices: readonly { readonly value: string; readonly label: string }[] = [
  { value: "", label: "Default" },
  ...modelAliases.map((model) => ({ value: model, label: modelTierName(model) })),
];

/** The wall-clock time of a date of the core, which comes in the person's zone with its offset. */
const wallClock = (date: string | null): string => (date === null ? "" : date.slice(0, 16));

export function draftOf(thing: ThingCard): ThingDraft {
  return {
    name: thing.name ?? "",
    description: thing.description ?? "",
    importance: String(thing.importance),
    durationMin: thing.durationMin,
    durationMax: thing.durationMax,
    startDate: wallClock(thing.startDate),
    finishDate: wallClock(thing.finishDate),
    repetitions: String(thing.repetitions),
    repetitionsUnit: thing.repetitionsUnit,
    wait: String(thing.wait),
    waitUnit: thing.waitUnit,
    weeklySchedule: thing.weeklySchedule,
    needs: thing.needs,
    dependencies: thing.dependencies.map(({ thingId, completionCriteria }) => ({
      thingId,
      completionCriteria: completionCriteria === "fullyFinished" ? "fullyFinished" : "temporallyFinished",
    })),
    model: thing.evaWork?.model ?? "",
    text: thing.evaWork?.text ?? "",
    file: thing.evaWork?.file ?? "",
  };
}

const sameList = (a: readonly unknown[], b: readonly unknown[]): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The fields of [draft] that differ from [thing], as the core reads them. A wrong number goes as it is: the core says why. */
export function formOf(thing: ThingCard, draft: ThingDraft): ThingForm {
  const before = draftOf(thing);
  const form: Record<string, unknown> = {};
  const text = (key: "name" | "durationMin" | "durationMax" | "repetitionsUnit" | "waitUnit"): void => {
    if (draft[key] !== before[key]) form[key] = draft[key];
  };
  text("name");
  if (draft.description !== before.description)
    form["description"] = draft.description === "" ? null : draft.description;
  if (draft.importance !== before.importance) form["importance"] = draft.importance;
  text("durationMin");
  text("durationMax");
  for (const key of ["startDate", "finishDate"] as const)
    if (draft[key] !== before[key]) form[key] = draft[key] === "" ? null : draft[key];
  for (const key of ["repetitions", "wait"] as const)
    if (draft[key] !== before[key]) form[key] = /^\d+$/u.test(draft[key].trim()) ? Number(draft[key]) : Number.NaN;
  text("repetitionsUnit");
  text("waitUnit");
  if (!sameList(draft.weeklySchedule, before.weeklySchedule)) form["weeklySchedule"] = draft.weeklySchedule;
  if (!sameList(draft.needs, before.needs)) form["needs"] = draft.needs;
  if (!sameList(draft.dependencies, before.dependencies)) form["dependencies"] = draft.dependencies;
  // Only a Thing of Eva has these fields: an empty one removes its key.
  // Both sides are trimmed: a stored text with a trailing newline is no change.
  for (const key of ["model", "text", "file"] as const)
    if (draft[key].trim() !== before[key].trim()) form[key] = draft[key].trim() === "" ? null : draft[key].trim();
  return form;
}

export interface DurationChoice {
  readonly label: string;
  readonly min: string;
  readonly max: string;
}

/** The four durations of the original editor, from 0, 5, 30 and 90 minutes to 5, 30, 90 and 240 minutes. */
export const durationChoices: readonly DurationChoice[] = [
  { label: "Under 5 min", min: "0m", max: "5m" },
  { label: "Under 30 min", min: "5m", max: "30m" },
  { label: "Under 1 h 30", min: "30m", max: "1h 30m" },
  { label: "Under 4 h", min: "1h 30m", max: "4h" },
];

const choiceLimits = [0, 5, 30, 90];

/** The choice of the expected duration, as the original picks it: the minimum and 67% of the span to the maximum. */
export function durationChoiceOf(minMinutes: number, maxMinutes: number): DurationChoice | null {
  const expected = Math.round((minMinutes + (maxMinutes - minMinutes) * 0.67) * 60) / 60;
  if (expected < 0) return null;
  const index = choiceLimits.findLastIndex((limit) => expected >= limit);
  return durationChoices[index] ?? null;
}

/** A window of the core's text, such as `mon,tue 09:00-17:00`. */
export function windowOf(text: string): ScheduleWindow {
  // A window with no day starts with the space, so the text keeps it.
  const [days = "", times = ""] = text.split(/\s+/u);
  const [start = "", end = ""] = times.split("-");
  const names = dayChoices.map((day) => day.value as string);
  return { days: days.split(",").filter((day): day is DayName => names.includes(day)), start, end };
}

export function windowText(window: ScheduleWindow): string {
  const days = dayChoices.map((day) => day.value).filter((day) => window.days.includes(day));
  return `${days.join(",")} ${window.start}-${window.end}`;
}

export type StateTone = "ok" | "warn" | "idle" | "failed";

export type ThingStateLabel = "Ready" | "Waiting" | "Blocked" | "Done for now" | "Done" | "Deleted";

/** The state of a Thing in one word, with the tone of its pill. */
export function stateOf(thing: ThingStateFacts): { readonly label: ThingStateLabel; readonly tone: StateTone } {
  if (thing.deleted) return { label: "Deleted", tone: "failed" };
  if (thing.completion === "fullyFinished") return { label: "Done", tone: "idle" };
  if (thing.completion === "temporarilyFinished") return { label: "Done for now", tone: "idle" };
  // The time left in the session blocks too: only a new session can change it (#1452).
  if (thing.blockReason === "dependency" || thing.blockReason === "time" || thing.unmetNeeds.length > 0)
    return { label: "Blocked", tone: "warn" };
  if (thing.state === "blocked") return { label: "Waiting", tone: "warn" };
  return { label: "Ready", tone: "ok" };
}

/** A span of minutes in short words, such as `1 h 20 min`. */
export function minutesWords(minutes: number): string {
  const whole = Math.max(0, Math.round(minutes));
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  if (hours === 0) return `${String(rest)} min`;
  return rest === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(rest)} min`;
}

const quoted = (names: readonly string[]): string => names.map((name) => `“${name}”`).join(", ");

/** A readable date of the core, such as `2026-12-21 09:00`. */
export const shownDate = (date: string): string => date.slice(0, 16).replace("T", " ");

/** The days left to the finish of a Thing, as its row shows them on the Things page (#1440). */
export function daysLeftWords(days: number): string {
  const count = (value: number): string => (value === 1 ? "1 day" : `${String(value)} days`);
  if (days === 0) return "Finish today";
  // A far finish reads better in years.
  if (days >= 730) return `${String(Math.floor(days / 365))} years left`;
  return days > 0 ? `${count(days)} left` : `${count(-days)} late`;
}

const reasonWords: Readonly<Record<ThingBlockReason, (thing: ThingCard) => string>> = {
  startDate: (thing) => `It starts on ${shownDate(thing.startDate ?? "")}.`,
  deletion: () => "It is deleted.",
  schedule: () => "Its weekly schedule does not include now.",
  time: (thing) =>
    thing.sessionMinutesLeft === null
      ? "It takes longer than the time left."
      : `It does not fit in the session: it needs ${minutesWords(thing.durationMinMinutes)}, and ${minutesWords(thing.sessionMinutesLeft)} ${thing.sessionMinutesLeft === 1 ? "is" : "are"} left.`,
  nextExecution: (thing) =>
    thing.nextExecutionDate === null
      ? "It was done a short time ago."
      : `It was done a short time ago. It comes back on ${shownDate(thing.nextExecutionDate)}.`,
  completion: () => "It is done.",
  recentRejection: () => "It was rejected a short time ago. It comes back later.",
  dependency: (thing) => {
    const open = thing.dependencies.filter((dependency) => !dependency.completed);
    const names = open.map((dependency) => dependency.name ?? dependency.thingId);
    return names.length === 1
      ? `It waits for ${quoted(names)} to be done.`
      : `It waits for these Things to be done: ${quoted(names)}.`;
  },
};

/** Why the Thing cannot be done now, or null when it can: the reason of the engine, and the Needs not met now. */
export function blockText(thing: ThingCard): string | null {
  const parts: string[] = [];
  if (thing.blockReason !== null && !thing.deleted && thing.completion !== "fullyFinished")
    parts.push(reasonWords[thing.blockReason](thing));
  if (thing.unmetNeeds.length > 0)
    parts.push(
      thing.unmetNeeds.length === 1
        ? `It needs ${quoted(thing.unmetNeeds)}, which is not met now.`
        : `It needs ${quoted(thing.unmetNeeds)}, which are not met now.`,
    );
  return parts.length === 0 ? null : parts.join(" ");
}

/** The reasons of the original rejection page. Each one changes one part of the Thing first. */
export const rejectionReasons = [
  { value: "need", title: "There is an unmet Need", hint: "Add the Need that this Thing waits for." },
  { value: "dependency", title: "Another Thing must be done first", hint: "Add the Thing that comes first." },
  { value: "time", title: "Not enough time", hint: "Choose the time that this Thing takes." },
  { value: "schedule", title: "It cannot be done now", hint: "Set the hours when it can be done." },
  { value: "frequency", title: "I did it a short time ago", hint: "Choose how often you want to do it." },
  { value: "importance", title: "Not as important", hint: "Choose its importance." },
  { value: "status", title: "It is no longer needed", hint: "Mark it as done, or delete it." },
] as const;

export type RejectionReason = (typeof rejectionReasons)[number]["value"];

/** True for the file of a Thing, which the file explorer shows in the Thing view. */
export const isThingFile = (path: string): boolean => path.toLowerCase().endsWith(thingEnd);

/** The end of the name of a Thing file. */
export const thingEnd = ".thing.md";

/**
 * The hint under the prompt of a Thing of Eva. The box holds the whole prompt that runs (#1442). For a standard
 * prompt, the person learns whether the text is Eva's or their own, and that an update never changes it unasked.
 */
export function promptHint(evaWork: NonNullable<ThingCard["evaWork"]>): string {
  if (evaWork.standard !== null && evaWork.standardEdited)
    return "Your own version of Eva's standard prompt runs, as you see it here. When Eva has a new version, she asks before she changes your text.";
  if (evaWork.standard !== null)
    return "This is Eva's standard prompt, and it runs as you see it here. Each update of Eva brings its newest version. Edit it freely. Eva then asks before she changes your text.";
  return "At each run, Eva answers it in a new chat. Leave it empty to only send the message and the file.";
}
