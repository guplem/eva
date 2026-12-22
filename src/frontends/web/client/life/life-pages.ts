/**
 * The lists of the Life pages, without React (#911): the words of the page of each kind of `Life/`
 * entity, its filters, its search, its order, its groups and its counts.
 */
import type { LifeEntity } from "../api/api.ts";
import { countOf } from "../projects/project-format.ts";
import { daySortKey, dayOf, sortKey, textOf } from "../../../../shared/case-rules.ts";
import type { LifeKind } from "../../../../shared/life-kinds.ts";
import { isClosedCase, goneStatuses, itemStatus, currentStepOf, itemCard, periodDays } from "./life-cards.ts";

export interface LifeFilter {
  readonly id: string;
  readonly label: string;
}

export interface LifeKindPage {
  /** The name of the page, the same as its entry in the main navigation. */
  readonly title: string;
  /** One line under the title of the empty page: what the folder holds. */
  readonly description: string;
  /** What the folder is for, and that Eva adds an entity on request. */
  readonly empty: string;
  readonly searchLabel: string;
  /** No filters: the page shows every entity. */
  readonly filters: readonly LifeFilter[];
  readonly defaultFilter: string;
}

/** The filter of a kind with no filter chips. */
const allFilter = "all";

/** The one table that drives the five pages. */
export const lifePages: Readonly<Record<LifeKind, LifeKindPage>> = {
  cases: {
    title: "Cases",
    description: "Matters with steps and an end, such as a claim, a refund or a move.",
    empty:
      "A case is a matter with a start and an end, such as a claim, a refund or a move. Ask Eva in a chat to open one.",
    searchLabel: "Search cases",
    filters: [
      { id: "open", label: "Open" },
      { id: "closed", label: "Closed" },
      { id: allFilter, label: "All" },
    ],
    defaultFilter: "open",
  },
  people: {
    title: "People",
    description: "The people who matter to you, and what you know about them.",
    empty: "Each person who matters to you gets a note here, with what you know about them. Ask Eva to add one.",
    searchLabel: "Search people",
    filters: [],
    defaultFilter: allFilter,
  },
  inventory: {
    title: "Inventory",
    description: "Everything you have or use, such as a car, a software licence, a subscription or a bank account.",
    empty:
      "An item is something you have or use, such as a car, a software licence or a bank account. Ask Eva to add one.",
    searchLabel: "Search the inventory",
    filters: [
      { id: "kept", label: "Kept" },
      { id: "gone", label: "Gone" },
      { id: allFilter, label: "All" },
    ],
    defaultFilter: "kept",
  },
  pets: {
    title: "Pets",
    description: "Your pets, with their care and their vet records.",
    empty: "Each pet gets a note here, with its care and its vet records. Ask Eva to add one.",
    searchLabel: "Search pets",
    filters: [],
    defaultFilter: allFilter,
  },
  periods: {
    title: "Periods",
    description: "The stretches of your life: jobs, studies, volunteer work and breaks.",
    empty: "A period is a job, a study, volunteer work or a sabbatical. Ask Eva to add one.",
    searchLabel: "Search periods",
    filters: [],
    defaultFilter: allFilter,
  },
};

// Filters, order, groups and counts

export function matchesLifeFilter(entity: LifeEntity, filter: string): boolean {
  if (filter === allFilter) return true;
  switch (entity.kind) {
    case "cases":
      return (filter === "closed") === isClosedCase(entity);
    case "inventory": {
      const gone = goneStatuses.has(itemStatus(entity) ?? "");
      return (filter === "gone") === gone;
    }
    default:
      return true;
  }
}

/** Case and the spaces around the query do not count. A `#` before a tag is optional. */
export function matchesLifeSearch(entity: LifeEntity, query: string): boolean {
  const wanted = query.trim().toLowerCase();
  if (wanted === "") return true;
  const texts = [
    entity.title,
    ...entity.aliases,
    entity.summary ?? "",
    ...entity.tags.flatMap((tag) => [tag, `#${tag}`]),
  ];
  return texts.some((text) => text.toLowerCase().includes(wanted));
}

function byTitle(first: LifeEntity, second: LifeEntity): number {
  return first.title.localeCompare(second.title, undefined, { sensitivity: "base" });
}

/** The day of the current step of an open case, as a key that sorts by time. */
function caseDueKey(entity: LifeEntity, now: Date): string | null {
  return daySortKey(currentStepOf(entity, now)?.due?.raw ?? null);
}

/** Text keys, newest or soonest as asked. A missing key goes last either way. */
function byKey(first: string | null, second: string | null, newestFirst: boolean): number {
  if (first === second) return 0;
  if (first === null) return 1;
  if (second === null) return -1;
  return first < second !== newestFirst ? -1 : 1;
}

function sortedCases(entities: readonly LifeEntity[], now: Date): LifeEntity[] {
  const open = entities.filter((entity) => !isClosedCase(entity));
  const closed = entities.filter(isClosedCase);
  const closedKey = (entity: LifeEntity): string | null => {
    const day = dayOf(textOf(entity.fields["closed"]));
    return day === null ? null : sortKey(day);
  };
  return [
    ...open.sort(
      (first, second) => byKey(caseDueKey(first, now), caseDueKey(second, now), false) || byTitle(first, second),
    ),
    ...closed.sort((first, second) => byKey(closedKey(first), closedKey(second), true) || byTitle(first, second)),
  ];
}

export interface LifeGroup {
  /** Null for the one group of a list that has no groups. */
  readonly label: string | null;
  readonly entities: readonly LifeEntity[];
}

function oneGroup(entities: LifeEntity[]): LifeGroup[] {
  return entities.length === 0 ? [] : [{ label: null, entities }];
}

/** The entities that the filter keeps, in the order and the groups of their kind. */
export function lifeGroups(kind: LifeKind, entities: readonly LifeEntity[], filter: string, now: Date): LifeGroup[] {
  const kept = entities.filter((entity) => matchesLifeFilter(entity, filter));
  switch (kind) {
    case "cases": {
      const sorted = sortedCases(kept, now);
      if (filter !== allFilter) return oneGroup(sorted);
      return [
        { label: "Open", entities: sorted.filter((entity) => !isClosedCase(entity)) },
        { label: "Closed", entities: sorted.filter(isClosedCase) },
      ].filter((group) => group.entities.length > 0);
    }
    case "inventory": {
      // Each key keeps the first spelling that it sees, so "TV" stays "TV".
      const types = new Map<string, { label: string; entities: LifeEntity[] }>();
      for (const entity of [...kept].sort(byTitle)) {
        const card = itemCard(entity);
        const type = card.kind === "inventory" ? (card.type ?? "") : "";
        const group = types.get(type.toLowerCase()) ?? { label: type === "" ? "Other" : type, entities: [] };
        group.entities.push(entity);
        types.set(type.toLowerCase(), group);
      }
      const groups = [...types.entries()]
        .sort(([first], [second]) => byKey(first === "" ? null : first, second === "" ? null : second, false))
        .map(([, group]) => group);
      // A heading over each single item would waste the width, so the list then has none.
      if (groups.every((group) => group.entities.length === 1))
        return oneGroup(groups.flatMap((group) => group.entities));
      return groups;
    }
    case "periods": {
      const fromKey = (entity: LifeEntity): string | null => {
        const day = periodDays(entity, now).from;
        return day === null ? null : sortKey(day);
      };
      return oneGroup(
        [...kept].sort((first, second) => byKey(fromKey(first), fromKey(second), true) || byTitle(first, second)),
      );
    }
    default:
      return oneGroup([...kept].sort(byTitle));
  }
}

function pairWords(first: number, firstWord: string, second: number, secondWord: string): string {
  return `${String(first)} ${firstWord} · ${String(second)} ${secondWord}`;
}

/** The sub line of a list, such as "3 open · 1 closed". */
export function lifeCounts(kind: LifeKind, entities: readonly LifeEntity[], now: Date): string {
  const count = (test: (entity: LifeEntity) => boolean): number => entities.filter(test).length;
  switch (kind) {
    case "cases": {
      const closed = count(isClosedCase);
      return pairWords(entities.length - closed, "open", closed, "closed");
    }
    case "inventory": {
      const gone = count((entity) => matchesLifeFilter(entity, "gone"));
      return pairWords(entities.length - gone, "kept", gone, "gone");
    }
    case "pets": {
      const died = count((entity) => textOf(entity.fields["death"]) !== null);
      return died === 0 ? countOf(entities.length, "pet") : pairWords(entities.length - died, "living", died, "died");
    }
    case "periods": {
      const going = count((entity) => periodDays(entity, now).goesOn);
      return pairWords(going, "going on", entities.length - going, "ended");
    }
    case "people":
      return `${String(entities.length)} ${entities.length === 1 ? "person" : "people"}`;
  }
}

/**
 * The entities that match the search but that the filter hides, such as a closed case while the
 * page shows the open ones. The page offers them, so an empty result never hides a match.
 */
export function lifeHiddenMatches(entities: readonly LifeEntity[], query: string, filter: string): number {
  if (filter === allFilter || query.trim() === "") return 0;
  return entities.filter((entity) => matchesLifeSearch(entity, query) && !matchesLifeFilter(entity, filter)).length;
}
