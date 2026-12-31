/**
 * The session as the home page of the web app shows and changes it (#1413): the active Thing, the time left, what
 * comes next, and the start flow of the original app. Plain code over `ThingsService`, with no AI turn. The session
 * is the file `Session.md` in the vault, so a chat that runs `eva things` and the web app see the same session.
 */
import { EvaError } from "../../shared/errors.ts";
import type { GroupAvoidanceType } from "./engine/models.ts";
import { duration, type Duration } from "./engine/zoned-date.ts";
import type { Need } from "./needs-file.ts";
import {
  applyThingChange,
  cardOf,
  redactThingCard,
  type ThingCard,
  type ThingForm,
  type ThingTarget,
} from "./thing-requests.ts";
import { dateToFileText } from "./thing-values.ts";
import type { ThingsService } from "./things-service.ts";
import type { SessionSettings } from "./things-session.ts";

/** How many ready Things the session sheet lists, as the old widget's larger sizes do. */
export const readyLimit = 5;

/** The length of a first session, as the original's time picker offers: one hour from now. */
const firstLength = duration({ hours: 1 });

/**
 * A length with no limit. The sort takes every Thing, and each card then says whether it fits in the session, as the
 * lists say (#1452). The active Thing gets no limit: the person already does it, so it never reads "does not fit".
 */
const anyLength = duration({ days: 365 });

/** The session settings with the names of the command line (`eva things session --json`). */
export interface SessionSettingsForm {
  readonly avoidedFolders?: readonly string[] | undefined;
  readonly avoidance?: GroupAvoidanceType | undefined;
  /** A number from 0 to 1. A Thing below it is never picked. */
  readonly minimumImportance?: number | undefined;
  /** The first Thing of a session is a short one. */
  readonly shortFirst?: boolean | undefined;
}

/** A Thing that a front end names: its name and its file. */
export interface ThingName {
  readonly name: string | null;
  readonly path: string;
}

export interface SessionCard {
  readonly zone: string;
  /** True while time is left in the session. */
  readonly running: boolean;
  readonly remainingMinutes: number;
  /** When the session ends, in the person's zone, or null with no session. */
  readonly endsAt: string | null;
  readonly active: ThingCard | null;
  readonly activeSince: string | null;
  /**
   * What a pick would give now: the Thing after the active one, or the first Thing when none is active. With none,
   * the reason, and the Things that only an unmet Need holds back.
   */
  readonly next: {
    readonly reason: "picked" | "noSessionTime" | "nothingToDo";
    readonly thing: ThingCard | null;
    readonly heldBack: readonly ThingName[];
  };
  /** The first ready Things from best to worst, but the active one, as the old widget lists them. */
  readonly ready: readonly ThingCard[];
  readonly readyTotal: number;
  readonly needs: readonly Need[];
  readonly unmetNeeds: readonly string[];
  readonly settings: Required<{ readonly [Key in keyof SessionSettingsForm]: NonNullable<SessionSettingsForm[Key]> }>;
  /** The folders that hold an open Thing, and each avoided folder: the choices of the avoided folders. */
  readonly folders: readonly string[];
  /** The default end of a new session, `HH:MM` in the zone: the length of the last session from now. */
  readonly suggestedUntil: string;
  /** What Eva could not read in the session file. */
  readonly problems: readonly string[];
}

/** The changes of a Thing that the card makes: the actions of the active Thing and of its rejection. */
export type SessionThingChange =
  | (ThingTarget & { readonly action: "reject"; readonly form: ThingForm })
  | (ThingTarget & { readonly action: "complete" | "delete" });

/** One change of the session from the home page. `until` is a wall-clock time, `HH:MM`, in the person's zone. */
export type SessionChange =
  | {
      readonly action: "start";
      readonly until: string;
      readonly unmetNeeds: readonly string[];
      readonly settings?: SessionSettingsForm | undefined;
    }
  | {
      readonly action: "change";
      readonly until?: string | undefined;
      readonly unmetNeeds?: readonly string[] | undefined;
      readonly settings?: SessionSettingsForm | undefined;
    }
  /** Asks for another Thing: the active one is left out. */
  | { readonly action: "next" }
  /** Changes a Thing. When the active Thing stops being active, the next one becomes active. */
  | { readonly action: "thing"; readonly change: SessionThingChange }
  /** Ends the session. [clearActive] is the answer that the active Thing is not finished. */
  | { readonly action: "end"; readonly clearActive: boolean };

/** Everything that the session card of the home page shows. It never writes. */
export function sessionCard(things: ThingsService): SessionCard {
  return things.atOneMoment(() => sessionCardNow(things));
}

function sessionCardNow(things: ThingsService): SessionCard {
  const overview = things.overview();
  const view = things.session();
  const { session } = view;
  const { zone, now } = overview;
  const running = view.remaining > 0;
  const active = view.active === null ? null : cardOf(overview, view.active.path, null, anyLength);
  const preview = things.previewPick({ avoid: view.active === null ? [] : [view.active.path] });
  // The sorted list removes each Thing that it takes, so a Thing that waited for it reads as free: each card says
  // whether the Thing itself is ready. The active and the next Thing show apart.
  const shownApart = [view.active?.path, preview.thing?.path];
  const ready = things
    .sorted(anyLength)
    .filter((entry) => !shownApart.includes(entry.path))
    .map((entry) => cardOf(overview, entry.path))
    .filter((card) => card.state === "ready" && card.unmetNeeds.length === 0);
  const length =
    session.sessionDuration !== null && session.sessionDuration > 0 ? session.sessionDuration : firstLength;
  const until = now.add(length).inZone(zone);
  return {
    zone,
    running,
    remainingMinutes: Math.ceil(view.remaining / duration({ minutes: 1 })),
    endsAt: running && session.sessionStart !== null ? dateToFileText(now.add(view.remaining).inZone(zone)) : null,
    active,
    activeSince:
      active === null || session.activeThingSetDate === null
        ? null
        : dateToFileText(session.activeThingSetDate.inZone(zone)),
    next: {
      reason: preview.reason,
      thing: preview.thing === null ? null : cardOf(overview, preview.thing.path),
      heldBack: preview.heldBack.map((entry) => ({ name: entry.thing.name, path: entry.path })),
    },
    ready: ready.slice(0, readyLimit),
    readyTotal: ready.length,
    needs: overview.needs,
    unmetNeeds: session.unmetNeeds,
    settings: {
      avoidedFolders: session.avoidedGroups,
      avoidance: session.groupAvoidanceType,
      minimumImportance: session.minimumImportanceRequired,
      shortFirst: session.startSessionWithShortTask,
    },
    folders: folderChoices(things),
    suggestedUntil: `${pad(until.hour)}:${pad(until.minute)}`,
    problems: view.problems,
  };
}

/** [card] with each text that leaves the core redacted. */
export function redactSessionCard(card: SessionCard, redact: (text: string) => string): SessionCard {
  const thing = (each: ThingCard | null): ThingCard | null => (each === null ? null : redactThingCard(each, redact));
  return {
    ...card,
    active: thing(card.active),
    next: {
      ...card.next,
      thing: thing(card.next.thing),
      heldBack: card.next.heldBack.map((each) => ({ ...each, name: each.name === null ? null : redact(each.name) })),
    },
    ready: card.ready.map((each) => redactThingCard(each, redact)),
    needs: card.needs.map((need) => ({ name: redact(need.name), sentence: redact(need.sentence) })),
    unmetNeeds: card.unmetNeeds.map(redact),
    settings: { ...card.settings, avoidedFolders: card.settings.avoidedFolders.map(redact) },
    folders: card.folders.map(redact),
    problems: card.problems.map(redact),
  };
}

/**
 * Runs [change], and answers the card as it is now. [redact] is Eva's redactor: the page holds the hidden form of a
 * Need name, so each name maps back to the Need that it hides.
 */
export function applySessionChange(
  things: ThingsService,
  change: SessionChange,
  redact: (text: string) => string,
): SessionCard {
  switch (change.action) {
    case "start":
    case "change": {
      // Read every value before the first write, so a bad one changes nothing.
      const length = change.until === undefined ? undefined : untilLength(things, change.until);
      const unmet = change.unmetNeeds === undefined ? undefined : realNeeds(things, change.unmetNeeds, redact);
      const settings = change.settings === undefined ? undefined : sessionSettings(things, change.settings, redact);
      if (unmet !== undefined) things.setUnmetNeeds(unmet);
      if (settings !== undefined) things.setSessionSettings(settings);
      // As in the app, a new end keeps the active Thing. With none, Eva picks the first Thing of the session.
      if (length !== undefined) things.startSession(length);
      break;
    }
    case "next": {
      const active = things.session().active;
      things.pickActive({ avoid: active === null ? [] : [active.path] });
      break;
    }
    case "thing": {
      const before = things.session().active;
      const changed = applyThingChange(things, change.change, redact);
      const after = things.session();
      // The Thing stopped being active: the next one takes its place, as the person asked for it with one tap.
      if (before !== null && after.active === null && after.remaining > 0) things.pickActive({ avoid: [changed.path] });
      break;
    }
    case "end":
      things.endSession({ clearActive: change.clearActive });
      break;
  }
  return sessionCard(things);
}

/** The time from now to the next moment of [until], `HH:MM` in the person's zone: tomorrow when it has passed today. */
export function untilLength(things: ThingsService, until: string): Duration {
  const match = /^(\d{1,2}):(\d{2})$/u.exec(until.trim());
  const hour = Number(match?.[1]);
  const minute = Number(match?.[2]);
  if (match === null || hour > 23 || minute > 59)
    throw new EvaError("thing_invalid", "The end of the session must be a time of day, such as 18:30.");
  const { now, zone } = things.overview();
  const local = now.inZone(zone);
  const fields = { hour, minute, second: 0, millisecond: 0, microsecond: 0 };
  const today = local.copyWithSameZone(fields);
  // Tomorrow from noon: 24 hours from a time near midnight can skip or repeat a day on the night of a clock change.
  const noon = local.copyWithSameZone({ ...fields, hour: 12, minute: 0 });
  const end = today.isAfter(local) ? today : noon.add(duration({ days: 1 })).copyWithSameZone(fields);
  return end.difference(local);
}

/** The real name of each Need that [names] give in the form that the page shows. A new name with a secret is refused. */
function realNeeds(things: ThingsService, names: readonly string[], redact: (text: string) => string): string[] {
  const needs = things.needs();
  return names.map((name) => {
    const found = needs.find((need) => redact(need.name) === name);
    if (found !== undefined) return found.name;
    if (redact(name) !== name) throw secretRefused();
    return name;
  });
}

function sessionSettings(
  things: ThingsService,
  form: SessionSettingsForm,
  redact: (text: string) => string,
): SessionSettings {
  const choices = folderChoices(things);
  return {
    ...(form.avoidedFolders === undefined
      ? {}
      : {
          // The page shows each folder that it offers in its hidden form, so the name maps back to that folder.
          avoidedGroups: form.avoidedFolders.map((folder) => {
            const found = choices.find((choice) => redact(choice) === folder);
            if (found !== undefined) return found;
            if (redact(folder) !== folder) throw secretRefused();
            return things.folderPath(folder);
          }),
        }),
    ...(form.avoidance === undefined ? {} : { groupAvoidanceType: form.avoidance }),
    ...(form.minimumImportance === undefined ? {} : { minimumImportanceRequired: form.minimumImportance }),
    ...(form.shortFirst === undefined ? {} : { startSessionWithShortTask: form.shortFirst }),
  };
}

/** The folders that hold an open Thing, and each avoided folder: the choices of the avoided folders. */
function folderChoices(things: ThingsService): string[] {
  const open = things.list().things.map((entry) => entry.thing.groupId);
  return [...new Set([...open, ...things.session().session.avoidedGroups])].sort((a, b) => a.localeCompare(b));
}

/** The vault sync never commits a file with a secret, so the session would stop syncing with no word to the person. */
const secretRefused = (): EvaError =>
  new EvaError("thing_invalid", "The text holds a secret, so Eva does not save it.");

const pad = (value: number): string => String(value).padStart(2, "0");
