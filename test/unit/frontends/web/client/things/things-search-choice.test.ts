import { afterEach, describe, expect, test } from "bun:test";
import { defaultSearchFilters, openSearchFilters } from "../../../../../../src/core/things/thing-search.ts";
import {
  defaultSearchChoice,
  placeChoice,
  readSearchChoice,
  saveSearchChoice,
  searchChoiceKey,
} from "../../../../../../src/frontends/web/client/things/things-search-choice.ts";
import { FakeStorage, removeStorage, useStorage } from "../../../../../support/browser-storage.ts";

afterEach(removeStorage);

describe("the choice of the Things page (#1440)", () => {
  test("stays as the person left it", () => {
    useStorage(new FakeStorage());
    expect(readSearchChoice()).toEqual(defaultSearchChoice);
    saveSearchChoice({ filters: ["archive:deleted"], sort: "updated" });
    expect(readSearchChoice()).toEqual({ filters: ["archive:deleted"], sort: "updated" });
  });

  test("a broken value or no storage gives the defaults, and a save never throws", () => {
    const storage = new FakeStorage();
    storage.setItem(searchChoiceKey, "{not json");
    useStorage(storage);
    expect(readSearchChoice()).toEqual(defaultSearchChoice);
    storage.setItem(searchChoiceKey, JSON.stringify({ filters: [1, "state:ready"], sort: "odd" }));
    expect(readSearchChoice()).toEqual({ filters: ["state:ready"], sort: "priority" });
    useStorage(undefined);
    expect(readSearchChoice()).toEqual(defaultSearchChoice);
    expect(() => saveSearchChoice(defaultSearchChoice)).not.toThrow();
  });

  // The start of the page before #1568, which it wrote to the storage of each browser.
  const oldDefault = [
    "state:ready",
    "state:blocked",
    "completion:notStarted",
    "completion:ongoing",
    "completion:temporarilyFinished",
    "archive:notDeleted",
  ];

  test("the old default, stored with no choice of the person, becomes the new one and keeps its sort (#1568)", () => {
    const storage = new FakeStorage();
    useStorage(storage);
    storage.setItem(searchChoiceKey, JSON.stringify({ filters: oldDefault, sort: "updated" }));
    expect(readSearchChoice()).toEqual({ filters: defaultSearchFilters, sort: "updated" });
    // A chip that the person turned on and off again moved its section to the end. The page looked the same.
    storage.setItem(searchChoiceKey, JSON.stringify({ filters: oldDefault.toReversed(), sort: "priority" }));
    expect(readSearchChoice()).toEqual(defaultSearchChoice);
  });

  test("a choice that an older page stored stays, also one near the old default (#1568)", () => {
    const storage = new FakeStorage();
    useStorage(storage);
    for (const filters of [
      [],
      oldDefault.slice(1),
      [...oldDefault, "place:Projects/2026-01-01-1000-example-app"],
      [...oldDefault, "completion:fullyFinished"],
    ]) {
      storage.setItem(searchChoiceKey, JSON.stringify({ filters, sort: "priority" }));
      expect(readSearchChoice()).toEqual({ filters, sort: "priority" });
    }
  });

  test("the filters of the old default stay when the person picks them on this page (#1568)", () => {
    useStorage(new FakeStorage());
    saveSearchChoice({ filters: oldDefault, sort: "priority" });
    expect(readSearchChoice()).toEqual({ filters: oldDefault, sort: "priority" });
  });

  test("a page for one place shows every open Thing of it, also a blocked one (#1568)", () => {
    expect(placeChoice("Projects/2026-01-01-1000-example-app", "updated")).toEqual({
      filters: [...openSearchFilters, "place:Projects/2026-01-01-1000-example-app"],
      sort: "updated",
    });
  });
});
