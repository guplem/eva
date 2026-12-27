/**
 * The search of every Thing (#1440), as the search page of the original app has it: filters in sections, a text, and
 * two sorts. Inside one section a Thing fits when it fits any chosen filter. It must fit each section that has a
 * chosen filter. Plain functions with no read, so the web page runs them at each tap with no request.
 */
import { extractTop } from "./fuzzy-match.ts";
import type { SearchCard } from "./thing-requests.ts";
import { isReady } from "./thing-view.ts";

export { placeLabel } from "./place-label.ts";

export type SearchSort = "priority" | "updated";

/** What the person chose: the ids of the chosen filters, the sort and the text. */
export interface SearchChoice {
  readonly filters: readonly string[];
  readonly sort: SearchSort;
  readonly text: string;
}

export interface SearchFilter {
  readonly id: string;
  readonly label: string;
  readonly fits: (thing: SearchCard) => boolean;
}

export interface SearchFilterGroup {
  readonly label: string;
  readonly filters: readonly SearchFilter[];
}

export interface SearchPlace {
  readonly folder: string;
  readonly label: string;
}

export type ImportanceBucket = "negligible" | "desirable" | "mandatory" | "critical";
export type DurationBucket = "short" | "medium" | "long" | "veryLong";

/** The four importance filters of the original: below 0.25, below 0.5, below 0.75, and the rest. */
export function importanceBucketOf(importance: number): ImportanceBucket {
  if (importance >= 0.75) return "critical";
  if (importance >= 0.5) return "mandatory";
  if (importance >= 0.25) return "desirable";
  return "negligible";
}

/** The four duration filters of the original, by the minimum duration: under 5, 30 and 90 minutes, and the rest. */
export function durationBucketOf(minutes: number): DurationBucket {
  if (minutes < 5) return "short";
  if (minutes < 30) return "medium";
  if (minutes < 90) return "long";
  return "veryLong";
}

/** The filters that the page starts with: what the person can do now (#1568). */
export const defaultSearchFilters: readonly string[] = [
  "state:ready",
  "completion:notStarted",
  "completion:ongoing",
  "archive:notDeleted",
];

/** The filters of every open Thing that is not deleted, also a blocked one and one that is done for now. */
export const openSearchFilters: readonly string[] = [
  "state:ready",
  "state:blocked",
  "completion:notStarted",
  "completion:ongoing",
  "completion:temporarilyFinished",
  "archive:notDeleted",
];

const needKey = (need: string): string => need.trim().toLowerCase();

/** The id of the filter that keeps only the Things of [folder], such as the folder of a project. */
export function placeFilterOf(folder: string): string {
  return `place:${folder}`;
}

/** Every filter, in the sections of the original, then the place, the Need and the finish day. */
export function searchFilterGroups(input: {
  readonly places: readonly SearchPlace[];
  readonly needs: readonly string[];
}): SearchFilterGroup[] {
  const importance = (bucket: ImportanceBucket, label: string): SearchFilter => ({
    id: `importance:${bucket}`,
    label,
    fits: (thing) => importanceBucketOf(thing.importanceValue) === bucket,
  });
  const length = (bucket: DurationBucket, label: string): SearchFilter => ({
    id: `duration:${bucket}`,
    label,
    fits: (thing) => durationBucketOf(thing.durationMinMinutes) === bucket,
  });
  const completion = (state: SearchCard["completion"], label: string): SearchFilter => ({
    id: `completion:${state}`,
    label,
    fits: (thing) => thing.completions.includes(state),
  });
  return [
    {
      label: "Readiness",
      filters: [
        // An unmet Need of the session blocks a Thing too, as its row says (#1452).
        { id: "state:ready", label: "To do", fits: (thing) => isReady(thing) },
        { id: "state:blocked", label: "Blocked", fits: (thing) => !isReady(thing) },
      ],
    },
    {
      label: "Completion",
      filters: [
        completion("notStarted", "Not started"),
        completion("ongoing", "Ongoing"),
        completion("temporarilyFinished", "Done for now"),
        completion("fullyFinished", "Done"),
      ],
    },
    {
      label: "Importance",
      filters: [
        importance("critical", "Critical"),
        importance("mandatory", "Mandatory"),
        importance("desirable", "Desirable"),
        importance("negligible", "Negligible"),
      ],
    },
    {
      label: "Duration",
      filters: [
        length("short", "Under 5 min"),
        length("medium", "5 to 30 min"),
        length("long", "30 to 90 min"),
        length("veryLong", "90 min or more"),
      ],
    },
    {
      label: "Archive",
      filters: [
        { id: "archive:notDeleted", label: "Not deleted", fits: (thing) => !thing.deleted },
        { id: "archive:deleted", label: "Deleted", fits: (thing) => thing.deleted },
      ],
    },
    {
      label: "Place",
      filters: input.places.map((place) => ({
        id: placeFilterOf(place.folder),
        label: place.label,
        fits: (thing) => thing.folder === place.folder,
      })),
    },
    {
      label: "Need",
      filters: input.needs.map((need) => ({
        id: `need:${needKey(need)}`,
        label: need,
        fits: (thing) => thing.needs.some((named) => needKey(named) === needKey(need)),
      })),
    },
    {
      label: "Finish day",
      filters: [
        { id: "finish:yes", label: "Has a finish day", fits: (thing) => thing.finishDate !== null },
        { id: "finish:no", label: "No finish day", fits: (thing) => thing.finishDate === null },
      ],
    },
  ];
}

export interface SearchResult {
  readonly shown: readonly SearchCard[];
  /** For each filter, how many of the shown Things fit it, as the chips of the original show. */
  readonly counts: ReadonlyMap<string, number>;
  /** How many chosen filters the page offers. A stored filter of a place or a Need that is gone does not count. */
  readonly chosen: number;
}

/**
 * The Things that [choice] shows, in its order, and the count of each filter. [offered] holds the places and the
 * Needs that the page offers. A chosen filter that it does not offer, such as a Need that is gone, does nothing, so
 * the person never sees an empty list with no chip to undo it.
 */
export function searchThings(
  things: readonly SearchCard[],
  choice: SearchChoice,
  offered: { readonly places: readonly SearchPlace[]; readonly needs: readonly string[] } = {
    places: placesOf(things),
    needs: things.flatMap((thing) => thing.needs),
  },
): SearchResult {
  const groups = searchFilterGroups(offered);
  const chosen = new Set(choice.filters);
  const sections = groups
    .map((group) => group.filters.filter((filter) => chosen.has(filter.id)))
    .filter((filters) => filters.length > 0);
  const filtered = things.filter((thing) => sections.every((filters) => filters.some((filter) => filter.fits(thing))));
  const text = choice.text.trim();
  const shown =
    text === ""
      ? filtered.toSorted(choice.sort === "priority" ? byPriority : byUpdate)
      : // The original ranks a text search by how similar each Thing is, and its sort waits.
        byText(filtered, text);
  const counts = new Map<string, number>();
  for (const group of groups)
    for (const filter of group.filters) counts.set(filter.id, shown.filter((thing) => filter.fits(thing)).length);
  return { shown, counts, chosen: [...counts.keys()].filter((id) => chosen.has(id)).length };
}

function placesOf(things: readonly SearchCard[]): SearchPlace[] {
  return [...new Set(things.map((thing) => thing.folder))].map((folder) => ({ folder, label: folder }));
}

const byPriority = (a: SearchCard, b: SearchCard): number => a.order - b.order;

/** The newest change first. A Thing that never changed goes last, in the order of the prioritization. */
function byUpdate(a: SearchCard, b: SearchCard): number {
  const time = (thing: SearchCard): number => (thing.updated === null ? -Infinity : Date.parse(thing.updated));
  return time(b) - time(a) || byPriority(a, b);
}

/** The text with no case and no accents, so "cafe" finds "Café". */
function plain(text: string): string {
  return (
    text
      .normalize("NFD")
      .replace(/\p{Mn}/gu, "")
      // NFD also splits a Korean syllable into its letters. NFC joins them again, so each length is the original's.
      .normalize("NFC")
      .toLowerCase()
  );
}

/** The text of each card, kept while the page holds the card: the search reads every Thing at each key. */
const searchableTexts = new WeakMap<SearchCard, string>();

/**
 * The text of [thing] that the search compares: its name and its description, as in the original. A missing one adds
 * nothing, so a Thing with neither never matches. Accents go away here: the original's matcher keeps them.
 */
function searchableText(thing: SearchCard): string {
  let text = searchableTexts.get(thing);
  if (text === undefined) {
    text = plain([thing.name, thing.description].filter((part) => part !== null).join(" "));
    searchableTexts.set(thing, text);
  }
  return text;
}

/** The original's limit and cutoff for the search page: at most 50 Things, each with a score of at least 35 of 100. */
const textLimit = 50;
const textCutoff = 35;

/** The Things most similar to [text], the most similar first, as the original's `thingsSearch` ranks them (#1450). */
function byText(things: readonly SearchCard[], text: string): SearchCard[] {
  const ordered = things.toSorted(byPriority);
  return extractTop(plain(text), ordered, searchableText, { limit: textLimit, cutoff: textCutoff }).map(
    ({ choice }) => choice,
  );
}
