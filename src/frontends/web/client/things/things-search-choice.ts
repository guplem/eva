/**
 * The filters and the sort of the Things page, as the person left them (#1440). Each browser keeps its own choice in
 * `localStorage`, as it keeps the navigation. The text of the search does not stay.
 */
import {
  defaultSearchFilters,
  openSearchFilters,
  placeFilterOf,
  type SearchSort,
} from "../../../../core/things/thing-search.ts";

export interface StoredSearchChoice {
  readonly filters: readonly string[];
  readonly sort: SearchSort;
}

export const searchChoiceKey = "eva.things-search";

/**
 * The number of the default filters that the page knew at the save. The page also stores the default, such as after a
 * change of the sort alone. The first default had no number, so a stored copy of it reads as no choice (#1568).
 */
const defaultsNumber = 2;

const isFirstDefault = (filters: readonly string[]): boolean =>
  filters.length === openSearchFilters.length && filters.every((id, index) => id === openSearchFilters[index]);

export const defaultSearchChoice: StoredSearchChoice = { filters: defaultSearchFilters, sort: "priority" };

/** The stored choice. A private window, blocked storage or a broken value gives the defaults. */
export function readSearchChoice(): StoredSearchChoice {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(searchChoiceKey) ?? "null");
    if (typeof stored !== "object" || stored === null) return defaultSearchChoice;
    const { filters, sort, defaults } = stored as Partial<Record<keyof StoredSearchChoice | "defaults", unknown>>;
    const known = Array.isArray(filters) ? filters.filter((id): id is string => typeof id === "string") : null;
    return {
      filters:
        known === null || (defaults === undefined && isFirstDefault(known)) ? defaultSearchChoice.filters : known,
      sort: sort === "updated" ? "updated" : "priority",
    };
  } catch {
    return defaultSearchChoice;
  }
}

export function saveSearchChoice(choice: StoredSearchChoice): void {
  try {
    localStorage.setItem(searchChoiceKey, JSON.stringify({ ...choice, defaults: defaultsNumber }));
  } catch {
    // A private window keeps no choice: the page still works, with the defaults at the next visit.
  }
}

/** The choice of a page that opens with only the Things of [folder]: every open one, also a blocked one (#1568). */
export function placeChoice(folder: string, sort: SearchSort): StoredSearchChoice {
  return { filters: [...openSearchFilters, placeFilterOf(folder)], sort };
}
