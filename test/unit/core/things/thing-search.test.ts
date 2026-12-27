import { describe, expect, test } from "bun:test";
import type { SearchCard } from "../../../../src/core/things/thing-requests.ts";
import {
  defaultSearchFilters,
  durationBucketOf,
  importanceBucketOf,
  openSearchFilters,
  searchFilterGroups,
  searchThings,
  type SearchChoice,
} from "../../../../src/core/things/thing-search.ts";

/** A card with only the fields that the search reads. */
function card(name: string, fields: Partial<SearchCard> = {}): SearchCard {
  return {
    id: name,
    path: `Life/Things/${name}.thing.md`,
    folder: "Life/Things",
    name,
    description: null,
    importance: "desirable",
    importanceValue: 0.25,
    durationMin: "5m",
    durationMax: "10m",
    durationMinMinutes: 5,
    durationMaxMinutes: 10,
    state: "ready",
    blockReason: null,
    completion: "notStarted",
    completions: ["notStarted"],
    deleted: false,
    active: false,
    needs: [],
    dependencies: [],
    startDate: null,
    finishDate: null,
    weeklySchedule: [],
    repetitions: 1,
    repetitionsUnit: "total",
    wait: 0,
    waitUnit: "day",
    completionDates: [],
    lastRejection: null,
    nextExecutionDate: null,
    sessionMinutesLeft: null,
    unmetNeeds: [],
    evaWork: null,
    updated: null,
    order: 0,
    daysLeft: null,
    place: "No project or case",
    ...fields,
  };
}

const choice = (filters: readonly string[], extra: Partial<SearchChoice> = {}): SearchChoice => ({
  filters,
  sort: "priority",
  text: "",
  ...extra,
});

const names = (cards: readonly SearchCard[]): string[] => cards.map((each) => each.name ?? "");

describe("the buckets of the original", () => {
  test("importance: below 0.25, 0.25, 0.5, and 0.75 or more", () => {
    expect([0, 0.24, 0.25, 0.5, 0.74, 0.75, 1].map(importanceBucketOf)).toEqual([
      "negligible",
      "negligible",
      "desirable",
      "mandatory",
      "mandatory",
      "critical",
      "critical",
    ]);
  });

  test("duration: by the minimum, under 5, 30 and 90 minutes", () => {
    expect([0, 4, 5, 29, 30, 89, 90, 600].map(durationBucketOf)).toEqual([
      "short",
      "short",
      "medium",
      "medium",
      "long",
      "long",
      "veryLong",
      "veryLong",
    ]);
  });
});

describe("searchThings", () => {
  const open = card("Open", { order: 1 });
  const later = card("Later", { order: 0, state: "blocked" });
  const done = card("Done", { order: 2, completion: "fullyFinished", completions: ["fullyFinished"] });
  const gone = card("Gone", { order: 3, deleted: true, completions: ["fullyFinished", "notStarted"] });
  const all = [open, later, done, gone];

  const paused = card("Paused", { order: 4, completion: "temporarilyFinished", completions: ["temporarilyFinished"] });

  test("the default filters are To do, Not started, Ongoing and Not deleted, and nothing else (#1568)", () => {
    expect(defaultSearchFilters).toEqual([
      "state:ready",
      "completion:notStarted",
      "completion:ongoing",
      "archive:notDeleted",
    ]);
    expect(names(searchThings([...all, paused], choice(defaultSearchFilters)).shown)).toEqual(["Open"]);
  });

  test("the open filters show each open, not deleted Thing, in the order of the prioritization", () => {
    expect(names(searchThings([...all, paused], choice(openSearchFilters)).shown)).toEqual(["Later", "Open", "Paused"]);
  });

  test("two filters of one section widen the result", () => {
    expect(names(searchThings(all, choice(["state:ready"])).shown)).toEqual(["Open", "Done", "Gone"]);
    expect(names(searchThings(all, choice(["state:ready", "state:blocked"])).shown)).toEqual(
      names(all.toSorted((a, b) => a.order - b.order)),
    );
  });

  test("a Thing that only an unmet Need of the session holds back is blocked, not to do (#1452)", () => {
    const held = card("Walk", { needs: ["No rain"], unmetNeeds: ["No rain"] });
    expect(names(searchThings([held], choice(["state:ready"])).shown)).toEqual([]);
    expect(names(searchThings([held], choice(["state:blocked"])).shown)).toEqual(["Walk"]);
  });

  test("filters of two sections narrow the result", () => {
    expect(names(searchThings(all, choice(["state:ready", "archive:notDeleted"])).shown)).toEqual(["Open", "Done"]);
  });

  test("a section with no chosen filter does not narrow, so no filter shows every Thing", () => {
    expect(searchThings(all, choice([])).shown).toHaveLength(4);
  });

  test("a Thing can fit two completion filters, as in the original", () => {
    expect(names(searchThings(all, choice(["completion:notStarted", "archive:deleted"])).shown)).toEqual(["Gone"]);
  });

  test("Finished and Deleted show the Things that the open filters hide", () => {
    const shown = searchThings(all, choice([...openSearchFilters, "completion:fullyFinished", "archive:deleted"]));
    expect(names(shown.shown)).toEqual(["Later", "Open", "Done", "Gone"]);
  });

  test("sorts by the last change, the newest first, and a Thing with no change last", () => {
    const old = card("Old", { updated: "2026-01-01T10:00:00+01:00" });
    const recent = card("Recent", { updated: "2026-12-01T10:00:00+01:00" });
    const never = card("Never", { updated: null });
    expect(names(searchThings([never, old, recent], choice([], { sort: "updated" })).shown)).toEqual([
      "Recent",
      "Old",
      "Never",
    ]);
  });

  test("filters by place, by Need and by a finish day", () => {
    const home = card("Home", { folder: "Projects/2026-01-01-1000-example-app", needs: ["At home"], daysLeft: 3 });
    const loose = card("Loose", { finishDate: null });
    const withFinish = { ...home, finishDate: "2026-12-23T10:00:00+01:00" };
    const cards = [withFinish, loose];
    expect(names(searchThings(cards, choice(["place:Projects/2026-01-01-1000-example-app"])).shown)).toEqual(["Home"]);
    expect(names(searchThings(cards, choice(["place:Life/Things"])).shown)).toEqual(["Loose"]);
    expect(names(searchThings(cards, choice(["need:at home"])).shown)).toEqual(["Home"]);
    expect(names(searchThings(cards, choice(["finish:yes"])).shown)).toEqual(["Home"]);
    expect(names(searchThings(cards, choice(["finish:no"])).shown)).toEqual(["Loose"]);
  });

  test("counts, for each filter, the shown Things that fit it, as the chips of the original", () => {
    const { counts } = searchThings(all, choice(openSearchFilters));
    expect(counts.get("state:ready")).toBe(1);
    expect(counts.get("state:blocked")).toBe(1);
    expect(counts.get("archive:deleted")).toBe(0);
  });

  test("a text finds a Thing by similarity, so a typing mistake still finds it (#1450)", () => {
    const cards = [card("Renew the passport", { order: 1 }), card("Walk the dog", { order: 0 })];
    expect(names(searchThings(cards, choice([], { text: "pasport" })).shown)).toEqual(["Renew the passport"]);
  });

  test("a text shows the more similar Thing first", () => {
    const cards = [
      card("Buy bread", { order: 0, description: "At the bakery" }),
      card("Bakery", { order: 1 }),
      card("Walk", { order: 2 }),
    ];
    expect(names(searchThings(cards, choice([], { text: "bakery" })).shown).slice(0, 2)).toEqual([
      "Bakery",
      "Buy bread",
    ]);
    expect(names(searchThings(cards, choice([], { text: "  BREAD " })).shown)[0]).toBe("Buy bread");
  });

  test("a text that is similar to nothing shows no Thing", () => {
    const cards = [card("Renew the passport"), card("Walk the dog")];
    expect(searchThings(cards, choice([], { text: "xyzzy qwv" })).shown).toEqual([]);
  });

  test("a text ignores the case and the accents", () => {
    const cards = [card("Café con leche"), card("Fix the bike")];
    expect(names(searchThings(cards, choice([], { text: "CAFE CON LECHE" })).shown)[0]).toBe("Café con leche");
    expect(names(searchThings(cards, choice([], { text: "fíx thé bíke" })).shown)[0]).toBe("Fix the bike");
  });

  test("a text keeps each Korean syllable whole, as the original compares it", () => {
    // Split into its letters, "학교" (school) shares two of them with "한국" (Korea) and passes the cutoff.
    expect(searchThings([card("한국")], choice([], { text: "학교" })).shown).toEqual([]);
  });

  test("a text searches the description too, and a Thing with no name or description never matches", () => {
    const cards = [card("Errand", { description: "pick up the parcel" }), card("", { name: null })];
    expect(names(searchThings(cards, choice([], { text: "parcel" })).shown)).toEqual(["Errand"]);
    expect(searchThings(cards, choice([], { text: "null" })).shown).toEqual([]);
  });

  test("a text shows at most 50 Things, as the original", () => {
    const cards = Array.from({ length: 60 }, (_, index) => card(`Buy milk ${index}`, { id: `milk-${index}` }));
    expect(searchThings(cards, choice([], { text: "buy milk" })).shown).toHaveLength(50);
  });

  test("an equal score keeps the order of the prioritization", () => {
    const cards = [card("Buy milk", { id: "b", order: 1 }), card("Buy milk", { id: "a", order: 0 })];
    expect(searchThings(cards, choice([], { text: "buy milk" })).shown.map((thing) => thing.id)).toEqual(["a", "b"]);
  });
});

describe("searchFilterGroups", () => {
  test("has the sections of the original, then place, Need and finish day", () => {
    const groups = searchFilterGroups({
      places: [{ folder: "Life/Things", label: "No project or case" }],
      needs: ["At home"],
    });
    expect(groups.map((group) => group.label)).toEqual([
      "Readiness",
      "Completion",
      "Importance",
      "Duration",
      "Archive",
      "Place",
      "Need",
      "Finish day",
    ]);
    expect(groups.find((group) => group.label === "Need")?.filters.map((filter) => filter.id)).toEqual([
      "need:at home",
    ]);
  });
});

describe("a stored filter that the page no longer offers (#1440)", () => {
  test("does nothing and does not count, so the list never empties with no chip to undo it", () => {
    const things = [card("Walk", { needs: ["At home"] })];
    const result = searchThings(things, choice(["need:garden", "place:Gone"]), {
      places: [{ folder: "Life/Things", label: "No project or case" }],
      needs: ["At home"],
    });
    expect(names(result.shown)).toEqual(["Walk"]);
    expect(result.chosen).toBe(0);
  });
});
