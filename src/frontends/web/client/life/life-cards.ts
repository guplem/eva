/**
 * The card of each kind of `Life/` entity (#911), and the facts of its front matter that the card
 * reads. `fields` holds what the YAML failsafe parser gives, so every value is text, a list or a map,
 * and an empty key is `""`. A file of an older vault can lack a key, so each value falls back and
 * never breaks a card.
 */
import type { LifeEntity } from "../api/api.ts";
import { linkOf, type FactLink } from "../projects/front-matter-facts.ts";
import { projectColor, projectInitials } from "../projects/projects-home.ts";
import { countOf } from "../projects/project-format.ts";
import {
  caseDeadline,
  caseStepRules,
  currentCaseStep,
  dayOf,
  isClosedCase as isClosedCaseFields,
  mapOf,
  sortKey,
  textOf,
  type PartialDay,
} from "../../../../shared/case-rules.ts";
import type { LifeKind } from "../../../../shared/life-kinds.ts";
import { withEntityNames } from "../text/vault-text-links.ts";
import {
  type LifeTone,
  type DayState,
  dayWords,
  dayState,
  dueWording,
  deadlineWording,
  ageWords,
  todayOf,
  dayAfter,
  monthWords,
  monthsBetween,
  lengthWords,
} from "./life-days.ts";

function capitalized(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

export interface LifePill {
  readonly text: string;
  readonly tone: LifeTone;
}

// Cases

export interface CaseStep {
  readonly text: string;
  readonly doneOn: string | null;
  readonly waitingFor: string | null;
  readonly due: DayState | null;
  readonly state: "done" | "current" | "todo";
}

/** The steps of a case. The current step is the first step without `done-on`. */
export function caseSteps(fields: LifeEntity["fields"], now: Date): CaseStep[] {
  return caseStepRules(fields).map((step) => ({
    text: step.text,
    doneOn: step.doneOn === null ? null : dayWords(step.doneOn),
    waitingFor: step.waitingFor,
    due: dayState(step.dueBy, now, dueWording),
    state: step.state,
  }));
}

export function isClosedCase(entity: LifeEntity): boolean {
  return isClosedCaseFields(entity.fields);
}

interface CurrentStep {
  readonly text: string;
  readonly waitingFor: string | null;
  readonly due: DayState | null;
}

export function currentStepOf(entity: LifeEntity, now: Date): CurrentStep | null {
  const step = currentCaseStep(entity.fields);
  return step === null
    ? null
    : { text: step.text, waitingFor: step.waitingFor, due: dayState(step.dueBy, now, dueWording) };
}

export function deadlineOf(
  value: unknown,
  now: Date,
): { readonly due: DayState | null; readonly cost: string | null } | null {
  const deadline = caseDeadline({ deadline: value });
  return deadline === null ? null : { due: dayState(deadline.date, now, deadlineWording), cost: deadline.cost };
}

// The card of each kind

export type LifeCardBody =
  | {
      readonly kind: "cases";
      readonly open: boolean;
      readonly closed: string | null;
      readonly progress: { readonly done: number; readonly total: number; readonly words: string } | null;
      readonly current: CurrentStep | null;
      readonly deadline: { readonly due: DayState | null; readonly cost: string | null } | null;
    }
  | {
      readonly kind: "people";
      readonly initials: string;
      readonly color: string;
      readonly relation: string | null;
      readonly contact: FactLink | null;
    }
  | {
      readonly kind: "inventory";
      readonly type: string | null;
      readonly model: string | null;
      readonly ids: readonly string[];
      readonly pill: LifePill | null;
      /** Null when the person owns it. */
      readonly owner: string | null;
      /** What the item costs each period, such as "9.99 EUR a month", or null. */
      readonly cost: string | null;
    }
  | {
      readonly kind: "pets";
      readonly initials: string;
      readonly color: string;
      readonly species: string | null;
      readonly breed: string | null;
      /** The age, or the years it lived. */
      readonly life: string | null;
      readonly died: boolean;
    }
  | {
      readonly kind: "periods";
      readonly type: string | null;
      /** The role at the organisation. */
      readonly work: string | null;
      readonly span: string | null;
      readonly length: string | null;
      readonly goesOn: boolean;
    };

export interface LifeCard {
  readonly title: string;
  readonly summary: string | null;
  readonly warnings: number;
  readonly body: LifeCardBody;
}

/** The pill beside the title of a card and of an entity page, or null when the state needs none. */
export function lifeCardPill(body: LifeCardBody): LifePill | null {
  switch (body.kind) {
    case "cases":
      return body.open ? null : { text: "Closed", tone: "idle" };
    case "inventory":
      return body.pill;
    case "pets":
      return body.died ? { text: "Died", tone: "idle" } : null;
    case "periods":
      return body.goesOn ? { text: "Going on", tone: "live" } : null;
    case "people":
      return null;
  }
}

export function lifeCardOf(entity: LifeEntity, now: Date): LifeCard {
  return {
    title: entity.title,
    summary: entity.summary,
    warnings: entity.warnings.length,
    body: cardBodies[entity.kind](entity, now),
  };
}

const cardBodies: Readonly<Record<LifeKind, (entity: LifeEntity, now: Date) => LifeCardBody>> = {
  cases: (entity, now) => {
    const steps = caseSteps(entity.fields, now);
    const done = steps.filter((step) => step.state === "done").length;
    const open = !isClosedCase(entity);
    const closed = textOf(entity.fields["closed"]);
    return {
      kind: "cases",
      open,
      closed: closed === null ? null : dayWords(closed),
      progress:
        steps.length === 0
          ? null
          : { done, total: steps.length, words: `${String(done)} of ${countOf(steps.length, "step")} done` },
      current: currentStepOf(entity, now),
      deadline: open ? deadlineOf(entity.fields["deadline"], now) : null,
    };
  },
  people: (entity) => {
    const relation = textOf(entity.fields["relation"]);
    const contact = textOf(entity.fields["contact"]);
    return {
      kind: "people",
      initials: projectInitials(entity.title),
      color: projectColor(entity.id),
      relation: relation === null ? null : withEntityNames(relation),
      contact: contact === null ? null : linkOf(contact),
    };
  },
  inventory: (entity) => itemCard(entity),
  pets: (entity, now) => ({
    kind: "pets",
    initials: projectInitials(entity.title),
    color: projectColor(entity.id),
    species: wordOf(entity.fields["species"]),
    breed: textOf(entity.fields["breed"]),
    life: petLife(entity.fields, now),
    died: textOf(entity.fields["death"]) !== null,
  }),
  periods: (entity, now) => periodCard(entity, now),
};

/** A lower-case word of the front matter, such as `dog`, as a label. */
function wordOf(value: unknown): string | null {
  const text = textOf(value);
  return text === null ? null : capitalized(text);
}

// Inventory

const itemStatusPills: Readonly<Record<string, LifePill>> = {
  // The accent of "In use", as on a project.
  "in-use": { text: "In use", tone: "live" },
  stored: { text: "Stored", tone: "idle" },
  // A lent thing waits to come back.
  lent: { text: "Lent", tone: "warn" },
  sold: { text: "Sold", tone: "idle" },
  gone: { text: "Gone", tone: "idle" },
  // A contract, a subscription or an account that the person ended (#940).
  ended: { text: "Ended", tone: "idle" },
};

export const goneStatuses: ReadonlySet<string> = new Set(["sold", "gone", "ended"]);

export function itemStatus(entity: LifeEntity): string | null {
  return textOf(entity.fields["status"])?.toLowerCase() ?? null;
}

/** Short forms of an ID key that read better in capitals. */
const idShortForms: ReadonlySet<string> = new Set(["vin", "imei", "mac", "id", "sn", "iban"]);

export function idLabel(key: string): string {
  return idShortForms.has(key.toLowerCase()) ? key.toUpperCase() : capitalized(key);
}

export function itemCard(entity: LifeEntity): LifeCardBody {
  // The folder is `Type - Model - ID`.
  const parts = entity.id.split(" - ").map((part) => part.trim());
  const named = parts.length > 1;
  const folderId = parts.length > 2 ? (parts.at(-1) ?? null) : null;
  const model = named ? parts.slice(1, parts.length > 2 ? -1 : undefined).join(" - ") : "";
  const ids = Object.entries(mapOf(entity.fields["ids"]) ?? {}).flatMap(([key, value]) => {
    const text = textOf(value);
    return text === null ? [] : [`${idLabel(key)} ${text}`];
  });
  const status = itemStatus(entity);
  const owner = textOf(entity.fields["owner"]);
  return {
    kind: "inventory",
    type: wordOf(entity.fields["type"]) ?? (named ? (parts[0] ?? null) : null),
    model: model === "" ? null : model,
    ids: ids.length > 0 ? ids : folderId === null ? [] : [folderId],
    pill:
      status === null
        ? null
        : Object.hasOwn(itemStatusPills, status)
          ? (itemStatusPills[status] ?? null)
          : { text: capitalized(status), tone: "idle" },
    owner: owner === null ? null : withEntityNames(owner),
    cost: costWords(entity.fields["cost"]),
  };
}

/**
 * The `cost` key of an item in words: one `{ amount, currency, every }`, or a list of them, each
 * named by `for`, such as the rent of a home. Null when no cost has an amount.
 */
function costWords(value: unknown): string | null {
  const costs = Array.isArray(value) ? value.flatMap((item) => oneCost(item, true) ?? []) : [oneCost(value, false)];
  const words = costs.filter((cost) => cost !== null);
  return words.length === 0 ? null : words.join(" · ");
}

function oneCost(value: unknown, named: boolean): string | null {
  const cost = mapOf(value);
  const amount = textOf(cost?.["amount"]);
  if (cost === null || amount === null) return null;
  const every = textOf(cost["every"]);
  const name = named ? wordOf(cost["for"]) : null;
  return [name, amount, textOf(cost["currency"]), every === null ? null : `a ${every}`]
    .filter((part) => part !== null)
    .join(" ");
}

// Pets and periods

function petLife(fields: LifeEntity["fields"], now: Date): string | null {
  const birth = dayOf(textOf(fields["birth"]));
  const deathText = textOf(fields["death"]);
  const death = dayOf(deathText);
  if (deathText !== null && birth === null) return `Died in ${death === null ? deathText : String(death.year)}`;
  if (birth === null) return null;
  return ageWords(birth, death ?? todayOf(now), deathText !== null);
}

const endedStatuses: ReadonlySet<string> = new Set(["ended", "closed", "done", "finished", "past", "over"]);

interface PeriodDays {
  readonly from: PartialDay | null;
  readonly fromText: string | null;
  readonly to: PartialDay | null;
  readonly toText: string | null;
  readonly goesOn: boolean;
}

export function periodDays(entity: LifeEntity, now: Date): PeriodDays {
  const { fields } = entity;
  // An old form names the keys `start` and `end`, and can say that it ended in `status`.
  const fromText = textOf(fields["from"]) ?? textOf(fields["start"]);
  const toText = textOf(fields["to"]) ?? textOf(fields["end"]);
  const to = dayOf(toText);
  const status = textOf(fields["status"])?.toLowerCase() ?? "";
  const goesOn =
    toText === null ? !endedStatuses.has(status) : to !== null && sortKey(dayAfter(to)) > sortKey(todayOf(now));
  return { from: dayOf(fromText), fromText, to, toText, goesOn };
}

/** The type of a period. An old form names the key `kind`. */
export function periodType(entity: LifeEntity): string | null {
  return wordOf(entity.fields["type"]) ?? wordOf(entity.fields["kind"]);
}

function periodCard(entity: LifeEntity, now: Date): LifeCardBody {
  const { from, fromText, to, toText, goesOn } = periodDays(entity, now);
  const fromWords = fromText === null ? null : from === null ? fromText : monthWords(from);
  const toWords = toText === null ? null : to === null ? toText : monthWords(to);
  const span =
    fromWords === null
      ? toWords === null
        ? null
        : `Until ${toWords}`
      : toWords !== null
        ? `${fromWords} to ${toWords}`
        : goesOn
          ? `${fromWords} to now`
          : `From ${fromWords}`;
  const today = todayOf(now);
  // A period that goes on counts up to today, even when its last day is set.
  const end = goesOn
    ? toText === null || to === null
      ? today
      : sortKey(dayAfter(to)) > sortKey(today)
        ? today
        : dayAfter(to)
    : to === null
      ? null
      : dayAfter(to);
  const months = from === null || end === null ? null : monthsBetween(from, end);
  const type = periodType(entity);
  const work = [textOf(entity.fields["role"]), textOf(entity.fields["org"])]
    .filter((part) => part !== null)
    .join(" at ");
  const same = (first: string, second: string): boolean => first.toLowerCase() === second.toLowerCase();
  return {
    kind: "periods",
    // A card says each fact once: a sabbatical needs no "Sabbatical" tag, and a summary can hold the work.
    type: type === null || same(type, entity.title) ? null : type,
    work: work === "" || (entity.summary ?? "").toLowerCase().startsWith(work.toLowerCase()) ? null : work,
    span,
    length: months === null || months < 0 ? null : lengthWords(months),
    goesOn,
  };
}
