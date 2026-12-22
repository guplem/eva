/**
 * The filters and the sort of the Things page, as the person left them (#1440). Each browser keeps its own choice in
 * `localStorage`, as it keeps the navigation. The text of the search does not stay.
 */
import { defaultSearchFilters, placeFilterOf, type SearchSort } from "../../../../core/things/thing-search.ts";

export interface StoredSearchChoice {
  readonly filters: readonly string[];
  readonly sort: SearchSort;
}

export const searchChoiceKey = "eva.things-search";

export const defaultSearchChoice: StoredSearchChoice = { filters: defaultSearchFilters, sort: "priority" };

/** The stored choice. A private window, blocked storage or a broken value gives the defaults. */
export function readSearchChoice(): StoredSearchChoice {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(searchChoiceKey) ?? "null");
    if (typeof stored !== "object" || stored === null) return defaultSearchChoice;
    const { filters, sort } = stored as Partial<Record<keyof StoredSearchChoice, unknown>>;
    return {
      filters: Array.isArray(filters)
        ? filters.filter((id): id is string => typeof id === "string")
        : defaultSearchChoice.filters,
      sort: sort === "updated" ? "updated" : "priority",
    };
  } catch {
    return defaultSearchChoice;
  }
}

export function saveSearchChoice(choice: StoredSearchChoice): void {
  try {
    localStorage.setItem(searchChoiceKey, JSON.stringify(choice));
  } catch {
    // A private window keeps no choice: the page still works, with the defaults at the next visit.
  }
}

/** The choice of a page that opens with only the Things of [folder]: the default filters, and that place. */
export function placeChoice(folder: string, sort: SearchSort): StoredSearchChoice {
  return { filters: [...defaultSearchFilters, placeFilterOf(folder)], sort };
}
